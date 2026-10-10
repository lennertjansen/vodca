import Foundation

let version = "0.0.0"

if CommandLine.arguments.dropFirst().first == "version" {
    print("vodca-helper \(version)")
} else {
    FileHandle.standardError.write("usage: vodca-helper version\n".data(using: .utf8)!)
    exit(2)
}
