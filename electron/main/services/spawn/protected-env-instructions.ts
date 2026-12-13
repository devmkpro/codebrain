export const PROTECTED_ENV_INSTRUCTIONS = `## Protected variables
Use access_secret_list for names only. Never try to read, infer, decrypt, print, log or send values to models, tools, commands, chats or files. Explain that values are protected. Masks are placeholders.
Use access_secret_create(name) for user entry in Codebrain. Use access_secret_copy_protected with source and destination names, access_secret_copy_env with name, authorized host ID and absolute remote .env path, or access_secret_compare with both names. Never read the destination to recover a value.
Check GitHub via access_secret_check_github(name). For direct GitLab authentication use access_secret_check_gitlab with paired names, e.g. name GITLAB_HUBBI_TOKEN and urlName GITLAB_HUBBI_URL.
Each operation needs user approval. Stop and report denials. Report only results. Other uses require dedicated mediated operations. Never bypass the vault.`;
