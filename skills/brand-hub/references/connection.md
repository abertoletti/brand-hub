# Connection and files

Use the instance shown in Agenti e API. Connect via Streamable HTTP at `/api/mcp` with an Authorization Bearer header. Use a dedicated key for limited brand access. OAuth at `/api/mcp-oauth-dynamic` grants workspace access. The client must be able to reach the host over its private network.

Download the CLI from Agenti e API. Use Node 22 or later. Store a key outside the repository in a file accessible only to its owner. Run `brandhub auth login --url https://HOST --key-file PATH`, then `brandhub status`. No key should appear in the command. The CLI stores the file path. For isolated jobs set BRANDHUB_URL and BRANDHUB_KEY_FILE together.

- `brandhub tools` returns the schemas available to this identity. `brandhub call brandGet @args.json` accepts arguments from a JSON file.
- `brandhub assets upload logo.png --brand ID --role logo` uploads private images up to 10 MiB each. Multiple paths are allowed. MCP brandAssetUpload accepts raw Base64 up to 3,000,000 decoded bytes.
- `brandhub media upload movie.mp4 --brand ID` streams a file into publishing storage. This can create a publicly readable URL. Only use it for materials approved for that purpose. Reuse the returned path. Inspect brandMediaList before retrying.
- For HTTP 401 verify the configured host, key and revocation. For 403 check the permitted brands and operations. For timeouts check current state before retrying any mutation. A missing channel may require an administrator to connect or assign it.
