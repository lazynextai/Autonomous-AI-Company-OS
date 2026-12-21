# Go client for Lazynext company operations

The client lives in this repository. Use the package path from [go.mod](go.mod).

```go
import lazynext "github.com/lazynextai/Autonomous-AI-Company-OS/sdk/go"
```

If an existing application points to the retired standalone repository, update the import and its module requirement together. Keep pinned builds until the application passes its own tests. This change leaves the HTTP routes and saved settings in place.

To check this client without a live account, run `go test ./...` inside this folder. The tests use local servers. The public waiting list stays closed. Use the [owner workspace](../../docs/workspace/README.md) for signup reviews and handovers.
