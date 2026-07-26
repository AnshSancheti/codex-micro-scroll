import ApplicationServices
import CoreGraphics
import Foundation
import IOKit.hid

private let targetProduct = "Creator Micro 2"
private let targetVendorID = 12346
private let targetProductID = 33432

private func deviceString(_ device: IOHIDDevice, _ key: String) -> String {
    IOHIDDeviceGetProperty(device, key as CFString) as? String ?? "unknown"
}

private func deviceInt(_ device: IOHIDDevice, _ key: String) -> Int {
    (IOHIDDeviceGetProperty(device, key as CFString) as? NSNumber)?.intValue ?? -1
}

private func inputValueCallback(
    context: UnsafeMutableRawPointer?,
    result: IOReturn,
    sender: UnsafeMutableRawPointer?,
    value: IOHIDValue
) {
    guard result == kIOReturnSuccess else { return }

    let element = IOHIDValueGetElement(value)
    let device = IOHIDElementGetDevice(element)
    guard deviceInt(device, kIOHIDVendorIDKey) == targetVendorID,
          deviceInt(device, kIOHIDProductIDKey) == targetProductID
    else {
        return
    }

    let usagePage = IOHIDElementGetUsagePage(element)
    let usage = IOHIDElementGetUsage(element)

    guard usagePage == UInt32(kHIDPage_GenericDesktop),
          usage == UInt32(kHIDUsage_GD_X) || usage == UInt32(kHIDUsage_GD_Y)
    else {
        return
    }

    let relative = IOHIDElementIsRelative(element)
    let axis = usage == UInt32(kHIDUsage_GD_X) ? "X" : "Y"
    let reportID = IOHIDElementGetReportID(element)
    let rawValue = IOHIDValueGetIntegerValue(value)
    let logicalMin = IOHIDElementGetLogicalMin(element)
    let logicalMax = IOHIDElementGetLogicalMax(element)
    let timestamp = IOHIDValueGetTimeStamp(value)

    print(
        "axis=\(axis) value=\(rawValue) range=\(logicalMin)...\(logicalMax) " +
        "report=\(reportID) relative=\(relative) timestamp=\(timestamp)"
    )
    fflush(stdout)
}

private func deviceMatchedCallback(
    context: UnsafeMutableRawPointer?,
    result: IOReturn,
    sender: UnsafeMutableRawPointer?,
    device: IOHIDDevice
) {
    guard result == kIOReturnSuccess else { return }
    guard deviceInt(device, kIOHIDVendorIDKey) == targetVendorID,
          deviceInt(device, kIOHIDProductIDKey) == targetProductID
    else {
        return
    }

    let product = deviceString(device, kIOHIDProductKey)
    let serial = deviceString(device, kIOHIDSerialNumberKey)
    let vendorID = deviceInt(device, kIOHIDVendorIDKey)
    let productID = deviceInt(device, kIOHIDProductIDKey)
    let usagePage = deviceInt(device, kIOHIDPrimaryUsagePageKey)
    let usage = deviceInt(device, kIOHIDPrimaryUsageKey)

    print(
        "matched product=\"\(product)\" serial=\(serial) vid=\(vendorID) pid=\(productID) " +
        "primaryUsage=\(usagePage):\(usage)"
    )
    fflush(stdout)
}

private struct ScrollOptions {
    var maxSpeed = 1_800.0
    var deadZone = 0.18
    var curve = 1.6
    var horizontal = false
    var invertVertical = false
}

private final class AxisState: @unchecked Sendable {
    private let lock = NSLock()
    private var x = 0.0
    private var y = 0.0

    func update(x: Double, y: Double) {
        lock.lock()
        self.x = max(-1, min(1, x))
        self.y = max(-1, min(1, y))
        lock.unlock()
    }

    func read() -> (x: Double, y: Double) {
        lock.lock()
        defer { lock.unlock() }
        return (x, y)
    }
}

private func argumentValue(_ name: String, in arguments: [String]) -> String? {
    guard let index = arguments.firstIndex(of: name), index + 1 < arguments.count else {
        return nil
    }
    return arguments[index + 1]
}

private func shapedAxis(_ value: Double, deadZone: Double, curve: Double) -> Double {
    let magnitude = abs(value)
    guard magnitude > deadZone else { return 0 }
    let normalized = (magnitude - deadZone) / (1 - deadZone)
    return copysign(pow(normalized, curve), value)
}

private func runScrollEmitter(arguments: [String]) -> Never {
    var options = ScrollOptions()
    if let value = argumentValue("--max-speed", in: arguments).flatMap(Double.init), value > 0 {
        options.maxSpeed = value
    }
    if let value = argumentValue("--dead-zone", in: arguments).flatMap(Double.init),
       value >= 0, value < 0.9 {
        options.deadZone = value
    }
    if let value = argumentValue("--curve", in: arguments).flatMap(Double.init), value > 0 {
        options.curve = value
    }
    options.horizontal = arguments.contains("--horizontal")
    options.invertVertical = arguments.contains("--invert-vertical")

    let trusted = AXIsProcessTrusted()
    if !trusted {
        fputs(
            "Accessibility permission is required to emit scroll events. " +
            "Enable it in System Settings > Privacy & Security > Accessibility, then restart.\n",
            stderr
        )
    }

    let state = AxisState()
    DispatchQueue.global(qos: .userInteractive).async {
        while let line = readLine() {
            let values = line.split(separator: " ").compactMap { Double($0) }
            if values.count >= 2 {
                state.update(x: values[0], y: values[1])
            }
        }
        state.update(x: 0, y: 0)
        exit(0)
    }

    let source = CGEventSource(stateID: .hidSystemState)
    let framesPerSecond = 120.0
    let nominalFrameDuration = 1.0 / framesPerSecond
    var verticalRemainder = 0.0
    var horizontalRemainder = 0.0
    var lastFrameTime = ProcessInfo.processInfo.systemUptime

    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(deadline: .now(), repeating: nominalFrameDuration, leeway: .microseconds(500))
    timer.setEventHandler {
        let now = ProcessInfo.processInfo.systemUptime
        let elapsed = min(max(now - lastFrameTime, 0), 0.05)
        lastFrameTime = now
        let axes = state.read()
        let shapedY = shapedAxis(axes.y, deadZone: options.deadZone, curve: options.curve)
        let shapedX = options.horizontal
            ? shapedAxis(axes.x, deadZone: options.deadZone, curve: options.curve)
            : 0

        let verticalSign = options.invertVertical ? 1.0 : -1.0
        verticalRemainder += shapedY * options.maxSpeed * elapsed * verticalSign
        horizontalRemainder += shapedX * options.maxSpeed * elapsed * -1

        let verticalPixels = Int32(verticalRemainder.rounded(.towardZero))
        let horizontalPixels = Int32(horizontalRemainder.rounded(.towardZero))
        verticalRemainder -= Double(verticalPixels)
        horizontalRemainder -= Double(horizontalPixels)

        guard verticalPixels != 0 || horizontalPixels != 0 else { return }
        let event = CGEvent(
            scrollWheelEvent2Source: source,
            units: .pixel,
            wheelCount: 2,
            wheel1: verticalPixels,
            wheel2: horizontalPixels,
            wheel3: 0
        )
        event?.post(tap: .cghidEventTap)
    }
    timer.resume()

    print(
        "Scroll emitter ready: maxSpeed=\(Int(options.maxSpeed))px/s " +
        "deadZone=\(options.deadZone) curve=\(options.curve)"
    )
    fflush(stdout)
    dispatchMain()
}

private func runHIDMonitor() -> Never {
    let manager = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone))
    let matching: [String: Any] = [
        kIOHIDVendorIDKey: targetVendorID,
        kIOHIDProductIDKey: targetProductID
    ]

    IOHIDManagerSetDeviceMatching(manager, matching as CFDictionary)
    IOHIDManagerRegisterDeviceMatchingCallback(manager, deviceMatchedCallback, nil)
    IOHIDManagerRegisterInputValueCallback(manager, inputValueCallback, nil)
    IOHIDManagerScheduleWithRunLoop(manager, CFRunLoopGetCurrent(), CFRunLoopMode.defaultMode.rawValue)

    let openResult = IOHIDManagerOpen(manager, IOOptionBits(kIOHIDOptionsTypeNone))
    guard openResult == kIOReturnSuccess else {
        fputs("Could not open HID manager: \(openResult)\n", stderr)
        exit(1)
    }

    print("Monitoring \(targetProduct) X/Y HID values. Press Control-C to stop.")
    fflush(stdout)
    CFRunLoopRun()
    fatalError("CFRunLoopRun unexpectedly returned")
}

let arguments = Array(CommandLine.arguments.dropFirst())
if arguments.contains("--stream") {
    runScrollEmitter(arguments: arguments)
} else {
    runHIDMonitor()
}
