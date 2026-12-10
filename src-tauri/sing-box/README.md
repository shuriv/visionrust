# sing-box binaries

Place the sing-box binary for your platform in this folder.

## Download

Go to https://github.com/SagerNet/sing-box/releases and download the binary for your OS:

| Platform | Download | Rename to |
|----------|----------|-----------|
| Windows x64 | `sing-box-*-windows-amd64.zip` | `sing-box.exe` |
| macOS Apple Silicon | `sing-box-*-darwin-arm64.tar.gz` | `sing-box-macos` |
| macOS Intel | `sing-box-*-darwin-amd64.tar.gz` | `sing-box-macos` |
| Linux x64 | `sing-box-*-linux-amd64.tar.gz` | `sing-box` |

## Setup

```bash
# Extract and copy (example for macOS ARM):
tar xzf sing-box-*-darwin-arm64.tar.gz
cp sing-box-*-darwin-arm64/sing-box sing-box-macos
chmod +x sing-box-macos
xattr -cr sing-box-macos    # macOS: remove quarantine

# Linux:
tar xzf sing-box-*-linux-amd64.tar.gz
cp sing-box-*-linux-amd64/sing-box sing-box
chmod +x sing-box
```

## Verify

```bash
./sing-box version
# or: ./sing-box-macos version
# or: ./sing-box.exe version
```

See ../BUILD.md for full instructions.
