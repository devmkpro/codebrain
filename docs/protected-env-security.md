# Variáveis protegidas e cópia SSH

O Codebrain cifra os valores globais com o mecanismo de armazenamento seguro do sistema e entrega apenas nomes e máscaras à interface. Na abertura de novos agentes, os nomes protegidos não são preenchidos no ambiente do processo. Isso não isola um CLI que possa executar código arbitrário com a mesma conta do usuário: ele pode ler arquivos acessíveis à conta, chamar recursos do sistema ou consultar destinos aos quais já tem acesso. Use uma conta ou sandbox separada para garantir isolamento contra o próprio agente.

A ferramenta `access_secret_copy_env` recebe somente o ID de um host autorizado, o nome da variável e o caminho absoluto de um arquivo `.env` ou `.env.sufixo`. Uma confirmação nativa, específica para cada operação, mostra host, caminho e nome antes de gravar. O valor segue no stdin do cliente SSH, não em argumentos, retorno ou mensagens do agente. O host SSH deve estar autorizado a agentes, ter autenticação não interativa e ser direto; este fluxo não usa senha interativa nem túneis SSM. O cliente exige verificação de chave de host. O servidor precisa de Python 3. O valor deve conter apenas letras ASCII, números ou `_ . / : + @ % = -`; valores de outro formato são recusados. O arquivo remoto fica com permissão 0600 e contém o valor em texto puro. Confie apenas em servidores e usuários autorizados a lê-lo.

O cliente preserva outras linhas, troca a chave indicada e recusa caminhos ou nomes fora dos formatos aceitos. A verificação de links simbólicos não protege contra alterações concorrentes maliciosas no sistema remoto; não use este recurso em diretórios controlados por outros usuários. Se a configuração ou o segredo mudar durante a confirmação, a operação é cancelada. Recusar, fechar a janela de confirmação ou a ausência de janela não autoriza a cópia.

## Operações locais no cofre

`access_secret_copy_protected` copia uma variável para um nome novo no mesmo cofre cifrado. O nome de destino precisa estar livre. `access_secret_compare` verifica se duas variáveis salvas têm valores iguais. Assim o agente pode conferir uma cópia ou saber se a chave preparada para uma rotação difere da atual. Ambas recebem apenas nomes e pedem confirmação a cada uso. A comparação retorna apenas o resultado de igualdade e é cancelada se algum valor mudar durante a aprovação.

## Histórico e saídas

A máscara existente cobre a saída de terminal encaminhada ao chat; não é uma garantia para todos os transportes. Mensagens e resultados de ferramentas estruturadas podem conter valores enviados pelo próprio CLI, e o Codebrain pode persistir respostas no banco de conversas. CLIs como Claude e Codex também podem gravar históricos nativos fora do Codebrain. A cifra da configuração não cifra automaticamente esses históricos, logs preexistentes, variáveis em sessões antigas ou arquivos `.env` locais e remotos. Não peça ao agente para imprimir, interpolar em comandos, enviar ao modelo ou ler o valor; use a ferramenta mediada pelo nome. Se um segredo já apareceu em conversas ou logs, trate-o como exposto e faça a rotação conforme sua política.

A ferramenta access_secret_copy_protected copia uma variável protegida para um novo nome protegido, após confirmação específica. Ela recusa substituir nomes existentes e cancela se a origem mudar durante a confirmação. Outros usos, como executar programas ou chamar serviços com segredos, ainda não são oferecidos por esta ferramenta.


A ferramenta access_secret_check_github verifica uma variável como token em GET https://api.github.com/user, mediante confirmação específica. Não executa processos nem escreve o token em arquivos ou argumentos; envia-o no cabeçalho HTTPS ao GitHub. Não segue redirecionamentos e descarta corpo e detalhes da resposta, retornando apenas aceito, rejeitado ou indisponível. O token existe na memória do processo e o GitHub o recebe; processos da mesma conta, depuradores ou dumps podem comprometer essa proteção.

A ferramenta `access_secret_check_gitlab` recebe somente os nomes de duas variáveis protegidas, como `GITLAB_HUBBI_TOKEN` e `GITLAB_HUBBI_URL`. O Codebrain mostra o endereço HTTPS completo na janela de confirmação. Se o usuário aceitar e as variáveis permanecerem iguais, o processo principal envia o token no cabeçalho PRIVATE-TOKEN de uma única consulta GET a /api/v4/user. A consulta não usa o conector Hubbi nem segue redirecionamentos. Só o resultado da autenticação retorna ao agente.

