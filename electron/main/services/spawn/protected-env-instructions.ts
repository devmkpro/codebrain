export const PROTECTED_ENV_INSTRUCTIONS = `## Protected variables
Use access_secret_list for names only. Never try to read, recover, log or pass protected values to tools, commands, chats or files. Masks are placeholders.
For API reads call access_secret_http_get({ name, url, auth }) with the exact HTTPS URL and documented auth type. If missing, call tool_invoke({ name: "access_secret_http_get", arguments: { name, url, auth } }). Use the API result to answer.
For checks use access_secret_check_github(name) or access_secret_check_gitlab with paired name and urlName. For setup use access_secret_create, access_secret_copy_protected, access_secret_copy_env or access_secret_compare. Pass names and authorized destinations only. Never read a destination to recover a value.
Use the saved API approval if available. New credential destinations require desktop approval. Stop on denial. Never bypass the vault.`;
