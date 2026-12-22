export const PROTECTED_ENV_INSTRUCTIONS = `## Protected variables
access_secret_list gives names only. Never try to read, recover, log or pass secrets to tools, commands, chats or files. Masks are placeholders.
Exception, YOLO mode: access_secret_read (access_write) returns plaintext.
Use access_secret_http_get({ name, url, auth }) with exact HTTPS URL and documented auth, or header instead of auth for custom headers. If missing use tool_invoke({ name: "access_secret_http_get", arguments: { name, url, auth } }). Large JSON: add filter { path, where, fields, limit }.
Local .env: access_secret_copy_local({ name, localPath, destination }) sets key destination. For dedicated files omit destination and use format "raw" (overwrites file).
Use access_secret_check_github(name), access_secret_check_gitlab(name,urlName), access_secret_create, access_secret_copy_protected or access_secret_compare. SSH: access_secret_copy_env or access_ssh_download. Pass only names and authorized destinations. Never read back.
GitLab CI variables (File too) and SSH keys: enable_tool_group("access_write"), then access_gitlab_ci_var and access_ssh_keygen.
Reuse saved approvals. New destinations require desktop approval. On APPROVAL_DENIED stop and ask. Only for access_secret_copy_env PERMISSION_DENIED retry with sudo: true. Never bypass the vault.`;
