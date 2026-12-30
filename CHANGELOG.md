# Changelog

All notable changes to Codebrain will be documented in this file.

## [3.3.24] — 2026-12-27

### Fixes

- O servidor MCP registra corretamente a automação nativa do Chrome e do desktop, corrigindo a falha de inicialização da v3.3.23.

## [3.3.23] — 2026-12-27

### Features

- O Codebrain usa `agent-browser` para abrir o Google Chrome e reaproveita a sessão do agente em chamadas repetidas.
- O `agent-desktop` controla aplicativos nativos após autorização e confirma quando o campo exibe exatamente o texto solicitado.

### Fixes

- Pedidos comuns de abrir o navegador pelo comando antigo usam o Chrome nativo. Sessões legadas de UC compatíveis são reutilizadas.
- Inclui as respostas clicáveis do chat e a cópia autorizada de variáveis protegidas para arquivos fora do projeto.

## [3.3.22] — 2026-12-27

### Fixes

- O chat mostra opções de resposta clicáveis e encaminha a escolha ao turno em andamento quando o provedor oferece esse recurso.
- O cofre copia variáveis para arquivos locais fora do projeto com caminho absoluto e confirmação do destino no aplicativo.

## [3.3.21] — 2026-12-24

### Features

- Os agentes enviam arquivos para as máquinas do cofre com `access_ssh_upload`, do grupo `access_write`. A cópia é conferida por SHA-256 e só substitui um arquivo existente com `overwrite`.

### Fixes

- Clientes MCP externos, como o Claude Desktop, escrevem no terminal SSH que abriram, mesmo depois de reconectar.
- Excluir uma pasta funciona quando ela está vazia ou quando os agentes dela já estão na lixeira.
- Excluir um agente pelo botão direito abre uma confirmação própria, e o painel de edição fecha quando o agente é excluído.
- As listas do painel de edição do agente aparecem na frente dele, e os menus da barra lateral respondem às setas e ao Esc.

## [3.3.20] — 2026-12-27

### Fixes

- A tela de importação de times libera o seletor de projetos e mantém o arquivo escolhido ao voltar para o formulário.

## [3.3.19] — 2026-12-27

### Fixes

- O chat mostra os botões de confiança do Claude Code assim que as opções chegam e exibe a pasta antes da confirmação.
- O aviso de falha tem um botão para reconectar o Claude Code. No Windows, o Codebrain também encontra a instalação do WinGet com um PATH desatualizado.

## [3.3.18] — 2026-12-23

### Features

- `access_secret_copy_env` agora copia uma variável do cofre para o `.env` de máquinas AWS acessadas por SSM. Antes, só funcionava com SSH direto e retornava `UNSUPPORTED`.
- Na cópia para AWS, o Codebrain abre o túnel depois da aprovação, pede o login SSO se a sessão expirou e mostra o ID da instância. "Sempre neste servidor" vale só para aquela instância.

## [3.3.17] — 2026-12-22

### Bug Fixes

- Agentes Claude carregam as ferramentas MCP só quando precisam. Antes, o prompt inicial trazia todas as ferramentas dos MCPs da conta e podia passar de 1 milhão de tokens e falhar com "Prompt is too long".

## [3.3.16] — 2026-12-22

### Features

- No modo YOLO, o agente usa todas as máquinas e credenciais do cofre, inclusive as não liberadas para agentes, e lê senhas, tokens e chaves em texto puro. Cada uso fica na auditoria, sem o valor.
- Agentes que já estavam em modo YOLO ganham esse acesso ao atualizar. O que o agente lê vai para o provedor do modelo: desative o modo em quem não deve ler credenciais.

## [3.3.15] — 2026-12-22

### Fixes

- No provedor personalizado, "Buscar modelos" volta a funcionar com APIs na internet, inclusive quando o endereço termina em /v1.
- Quando a busca de modelos falha, o diálogo mostra o motivo: chave recusada, endereço sem lista de modelos ou outra falha.

## [3.3.14] — 2026-12-22

### Features

- Agentes criam, consultam, rotacionam e revogam variáveis de CI do GitLab com `access_gitlab_ci_var`, inclusive do tipo Arquivo. O valor vai do cofre direto para a API e nunca chega ao agente, a respostas ou a logs.
- `access_ssh_keygen` gera uma chave SSH ed25519 dedicada e a guarda no cofre. O agente recebe só a chave pública e a impressão digital.
- Modo YOLO no botão direito do agente: depois de uma confirmação, o Codebrain aprova sozinho os pedidos de permissão daquele agente, sem precisar clicar em "Sempre para este agente" em cada um. Máquinas que o cofre não libera continuam bloqueadas, e cada aprovação fica na auditoria.

## [3.3.13] — 2026-12-21

### Features

- Consultas de API com variável protegida leem respostas de até 8 MiB. O agente pode filtrar o JSON por caminho, condição e campos antes do limite de 128 KiB do que ele recebe.
- Quando a resposta não cabe, o agente recebe a estrutura do JSON para montar o filtro, em vez de um erro. Cada consulta informa o horário em que foi feita.

## [3.3.12] — 2026-12-21

### Fixes

- No diálogo da meta, a lista de tempo abria atrás da janela e não dava para escolher. O mesmo valia para as listas do provedor personalizado.
- Uma lista de opções sem espaço embaixo abre para cima, e a tecla Esc fecha só a lista, sem fechar o diálogo.

## [3.3.11] — 2026-12-21

### Features

- Meta: defina o que o agente precisa entregar, pelo botão de alvo ao lado do campo de mensagem. Se ele parar antes de terminar, o Codebrain manda a meta de volta e pede uma revisão do que falta.
- Você escolhe quanto tempo o agente pode ficar parado antes do lembrete, de 2 minutos a 2 horas, e pode pausar, editar, retomar ou encerrar a meta quando quiser.
- Só o agente que prova que atingiu a meta, em duas conferências, encerra os lembretes. Se ele depender de você, a barra da meta mostra o que falta.
- A meta continua valendo depois de reiniciar o Codebrain, abre o agente se ele estiver parado e espera quando a equipe dele ainda está trabalhando.

## [3.3.10] — 2026-12-20

### Features

- Na primeira abertura, o Codebrain mostra as skills e os agentes dos harness instalados no computador, e você escolhe o que importar, com ou sem projeto aberto.
- As skills do Codebrain ficam disponíveis em todos os harness instalados, cada um na pasta que ele lê. As skills que você já tinha não são alteradas.
- Configurações > Importação local foi reorganizada: abas por tipo, filtro por origem, busca e seleção em lote. Também procura dentro de um projeto, e o agente importado aparece na barra lateral.
- Dá para pedir várias instalações seguidas no Marketplace, sem esperar a anterior terminar.
- Na barra lateral, pastas e agentes podem ser arrastados para dentro de outras pastas ou movidos pelo menu.

### Fixes

- As páginas Skills e Marketplace não travam mais ao abrir e ao buscar.
- As skills do Kimi Code eram gravadas em uma pasta que ele não lê.
- O botão de expandir a barra lateral aparece também na página Novo agente.
- O zoom não muda mais ao minimizar a janela e voltar.
- Os botões de fechar em Aguardando respostas ficaram alinhados.

## [3.3.9] — 2026-12-19

### Features

- Em Configurações > Modelo padrão, a opção "Abrir agentes ao iniciar o Codebrain" pode ser desligada. Cada agente fica parado, sem ocupar memória, até você clicar nele ou outro agente mandar uma mensagem.
- Um agente parado aparece para os outros agentes e abre sozinho quando recebe uma mensagem. Antes, a mensagem voltava com erro.

### Fixes

- Arquivos e pastas citados na conversa aparecem só com o nome, como link. Um clique abre o código no VS Code ou no Cursor, na linha citada; outros arquivos abrem no programa padrão ou aparecem na pasta.

## [3.3.8] — 2026-12-19

### Fixes

- A abertura não trava mais para quem tem muitas conversas salvas. O Codebrain relia todas elas do disco a cada consulta de um agente; agora lê cada uma uma vez. Num teste com 48 agentes e 373 conversas, a maior pausa caiu de 16 segundos para meio segundo.
- Ao clicar em atualizar, o Codebrain encerra os agentes, os comandos e os servidores MCP antes de abrir o instalador, e nenhum agente novo abre nesse intervalo.
- O instalador para Windows fecha tudo o que roda da pasta do Codebrain e tenta de novo quando algo volta a abrir. Se não conseguir, reabre a versão instalada.

## [3.3.7] — 2026-12-19

### Features

- Os avatares dos agentes têm desenho próprio do Codebrain: cabeça em dois hemisférios como o logo, tela no rosto e olhos escritos em código. Cada agente mantém a forma, a cor e a expressão que já tinha.

### Fixes

- Com muitos agentes, a abertura não relê mais as skills a cada agente. Num teste com 48 agentes simulados, todos ficam prontos em cerca de 22 segundos; antes, não terminavam em 75.
- Na abertura, os agentes do Antigravity, do Gemini e de CLIs ACP só iniciam o processo na primeira mensagem, e a conversa salva é retomada.
- Os olhos dos avatares não saem mais do rosto, e o livro, o terminal e os outros objetos de atividade voltam a ter contorno.

## [3.3.6] — 2026-12-18

### Fixes

- Restaurar uma aba antiga ou iniciar um agente com um caminho que deixou de existir não recria mais a pasta do projeto.
- O Antigravity usa os modelos anunciados pela sessão do CLI, inclusive quando o catálogo antigo ainda estava salvo no Codebrain.
- Ao mudar manualmente para um CLI que pede autenticação, o chat mostra o cartão de login e mantém as mensagens na fila até o login terminar.

## [3.3.5] — 2026-12-18

### Features

- Agentes de projetos diferentes podem trocar mensagens e devolver resultados de tarefas ao solicitante.
- Com sua aprovação, o Codebrain copia uma variável do cofre para uma chave do .env ou para um arquivo dedicado no projeto do agente. A nova ferramenta access_secret_copy_local leva o catálogo a 359 ferramentas MCP registradas.

## [3.3.4] — 2026-12-17

### Fixes

- A barra lateral e o cartão de atualização deixam de usar seletores :has() que forçavam o navegador a recalcular estilos da página inteira. A respiração dos avatares também roda na GPU, com o mesmo desenho. Com 40 agentes em chamas respondendo ao mesmo tempo, a janela vai de cerca de 80 para 120 a 126 FPS de mediana depois de recarregada.
- Com muitos agentes, o chat agrupa as atualizações de estado e de papéis, e para de redesenhar cada painel a cada 10 segundos.

## [3.3.3] — 2026-12-17

### Fixes

- O fogo dos avatares (chamas, halo e faíscas) e as animações da lista de agentes rodam na GPU, com o mesmo desenho. Com 45 agentes em chamas, a interface foi de 38 para 165 FPS de mediana.
- Com muitos agentes respondendo ao mesmo tempo, a barra lateral recebe os estados em lote e não redesenha a cada pedaço de resposta.

## [3.3.2] — 2026-12-17

### Fixes

- Com muitos agentes, a barra lateral não anima mais as linhas fora da tela, e as bolinhas de atividade rodam na GPU. As linhas visíveis continuam animadas.

## [3.3.1] — 2026-12-17

### Features

- Agentes copiam qualquer arquivo, inclusive .env, de um host SSH do cofre (direto ou por túnel SSM) para a pasta do usuário com `access_ssh_download`, sem aprovação por cópia. O conteúdo vai direto ao disco e não passa pela conversa.

## [3.3.0] — 2026-12-17

### Features

- Agentes Codex compartilham um único processo por MCP stdio sem estado (ex.: http-toolkit, aws-mcp), em vez de uma cópia por agente. Desligue em `~/.codebrain/mcp-sharing.json`.
- Modo dev ganha um contador de FPS e travamentos (Ctrl+Alt+P) e um teste de carga com agentes e terminais (`scripts/dev-stress/run.ps1`), com perfis de CPU e relatórios.

### Fixes

- A busca de arquivos do MCP não bloqueia mais o processo principal, que congelava a interface por segundos com vários agentes.
- A interface não redesenha tudo a cada evento dos agentes: com 6 agentes e 4 terminais, o FPS médio no teste foi de 18 para 37 e os bloqueios do processo principal sumiram.
- O MCP da Cloudflare volta a aparecer nas sessões: o proxy OAuth aceita tokens com dois-pontos.
## [3.2.5] — 2026-12-17

### Features

- A cópia de variáveis protegidas para servidores aceita permissões permanentes e pode gravar com sudo, preservando o dono e as permissões do arquivo.
- Consultas a APIs com variáveis protegidas aceitam cabeçalhos personalizados.

### Fixes

- Descrições MCP mais curtas mantêm o catálogo inicial dentro do limite de tamanho.
- O cofre explica por que uma operação foi recusada e o terminal SSH indica quando espera senha ou confirmação.

## [3.2.4] — 2026-12-17

### Features

- Copiar segredo para um servidor agora tem "Sempre neste servidor" e "Sempre em qualquer servidor". O botão de revogar nas Configurações apaga essas permissões também.
- A cópia para o servidor pode gravar com sudo, mantém o dono e as permissões do arquivo e devolve quantos caracteres gravou.
- A consulta de API com variável protegida aceita cabeçalhos próprios, como X-Enterprise-Token.

### Fixes

- Os erros do cofre dizem o motivo: recusa do usuário, falta de permissão, sudo pedindo senha, falha de SSH, variável inexistente ou em formato não aceito.
- A leitura do terminal SSH mostra se o comando terminou, ainda roda ou espera senha ou confirmação, e a escrita recusada explica por quê.

## [3.2.3] — 2026-12-17

### Fixes

- O menu do botão direito dos agentes, das conversas e das pastas de time não some mais assim que abre.

## [3.2.2] — 2026-12-17

### Fixes

- O aviso de atualização virou um card com o progresso do download, o botão Reiniciar quando a versão está pronta e o motivo completo em caso de erro. A barra lateral abre espaço para ele.
- O card do time cabe na barra lateral em qualquer largura e densidade.
- A linha de ferramentas dos cards de Skills não passa mais da borda do card.

## [3.2.1] — 2026-12-17

### Fixes

- Ctrl+T abre uma conversa nova com o agente aberto. Sem agente na tela, abre a criação de agente. O antigo seletor de provider saiu do app.
- Links no chat pedem onde abrir: no navegador do Codebrain, ao lado da conversa, ou no navegador do sistema. Também dá para copiar o link.
- Pensamentos seguidos do agente aparecem num item só, que mostra todos ao abrir.
- A janela Abrir projeto rola a lista quando há muitas pastas, com a busca e os botões sempre visíveis.
- A última pasta da barra lateral não fica mais cortada embaixo do card do time.

## [3.2.0] — 2026-12-16

### Features

- A interface foi redesenhada: chat, páginas, busca e barra lateral têm visual novo, e os agentes animados mostram o que estão fazendo.
- Agentes ganham níveis, missões e recompensas conforme trabalham. A página de progresso reúne a evolução do time.
- Um onboarding animado apresenta o Codebrain em novas instalações e mostra as novidades a quem já usa. Ele pode ser pulado e revisto pelo menu Ajuda.
- Squads podem ser criados do zero, com edição de cada agente antes de instalar.
- As conversas ficam agrupadas por agente na barra lateral.
- A densidade compacta, normal ou ampla ajusta espaço, letra e controles no app. A escolha fica em Configurações, em Geral.
- Os atalhos seguem o sistema, com as teclas do Mac quando o app roda em macOS.

### Fixes

- Quando o login do Claude expira, o Codebrain avisa e permite entrar de novo com um clique.
- A janela de credencial protegida tem visual novo, tema claro e escuro e opção de mostrar o valor. O agente continua vendo só o nome da variável.
- A Lixeira foi refeita, e os botões de fechar têm mais contraste.
- As animações vêm ligadas por padrão e podem ser reduzidas nas Configurações.

## [3.1.17] — 2026-12-16

### Fixes

- A Lixeira de agentes permite restaurar agentes pela barra lateral ou pelo menu Mais durante o prazo de sete dias.
- A divisória entre o chat e os terminais SSH pode ser arrastada. O Codebrain guarda a largura escolhida e mantém as sessões abertas durante o ajuste.

## [3.1.16] — 2026-12-16

### Features

- Abra vários terminais SSH no painel lateral. O botão de adicionar mantém as outras sessões abertas e a grade acompanha a largura do painel.
- Arraste arquivos para o histórico ou para o campo de mensagem. O seletor de anexos abre com todos os tipos de arquivo.

### Fixes

- O catálogo de modelos do Kiro aparece na criação e nas configurações do agente, antes de abrir uma conversa.
- As saídas de ferramentas ficam recolhidas. Fechar uma saída longa mantém a posição na conversa.
- O Windows usa a moldura nativa nas janelas do Codebrain. O terminal destacado acompanha a mesma sessão SSH, e os controles do chat se ajustam à largura disponível.
- Todas as entradas em SSHs e máquinas têm uma ação de remoção. Os acessos e chaves detectados podem ser restaurados à lista.

## [3.1.15] — 2026-12-15

### Fixes

- Durante uma resposta, o chat atualiza só o trecho em andamento. O histórico completo é carregado ao abrir a conversa e quando uma mensagem é salva.
- Claude Code libera o processo após dez minutos de inatividade quando não há trabalho pendente. Gemini e Antigravity também liberam processos ociosos quando permitem retomar a sessão.
- O painel de desempenho separa a memória residente do Electron, dos agentes e dos demais processos filhos no Windows e no Linux.

## [3.1.14] — 2026-12-14

### Fixes

- Rascunhos longos rolam dentro do campo de mensagem e mantêm os botões do chat visíveis, inclusive em janelas baixas.

## [3.1.13] — 2026-12-14

### Features

- Agentes salvos podem lembrar permissões de API para uma variável ou para todas, nos respectivos domínios aprovados. A revogação fica em Configurações → Variáveis de ambiente.

### Fixes

- O build de Windows pode ser repetido automaticamente quando uma dependência falha no download.

## [3.1.12] — 2026-12-14

### Features

- Consultas autenticadas podem lembrar a autorização de uma variável ou de todas as variáveis para o agente salvo, nos respectivos domínios aprovados. Revogue permissões em Configurações → Variáveis de ambiente.

## [3.1.11] — 2026-12-14

### Features

- Agentes consultam APIs HTTPS usando o nome de uma variável protegida. O Codebrain pede aprovação da URL e aplica o token sem mostrá-lo ao agente.

### Fixes

- Conversas retomadas recebem as instruções atuais para localizar ferramentas do MCP mesmo com o catálogo em cache.

## [3.1.10] — 2026-12-14

### Features

- Agentes consultam APIs HTTPS com variáveis protegidas do Codebrain. O usuário aprova a URL e o agente recebe a resposta da API com o token oculto.

### Fixes

- Conversas retomadas recebem as instruções atuais para localizar ferramentas com catálogo em cache. A verificação de credenciais do Git Digest mantém a cobertura e usa diretórios temporários com criação e limpeza síncronas.

## [3.1.9] — 2026-12-14

### Features

- Agentes consultam APIs HTTPS usando o nome da variável protegida. O Codebrain pede aprovação para o destino, aplica a credencial e devolve a resposta da API sem expor o token.

### Fixes

- Agentes iniciados ou retomados recebem as instruções para descobrir a ferramenta mesmo com o catálogo em cache, dentro do limite de tamanho do prompt.

## [3.1.8] — 2026-12-14

### Features

- Consulte APIs HTTPS pelo nome de uma variável protegida. Após aprovação do destino, o Codebrain envia a credencial e retorna a resposta protegida ao agente.

### Fixes

- Conversas ACP retomadas recebem instruções para encontrar ferramentas mesmo com o catálogo em cache. As instruções de descoberta respeitam os limites de tamanho do chat.

## [3.1.7] — 2026-12-14

### Features

- Agentes podem consultar APIs HTTPS com variáveis protegidas. O Codebrain pede aprovação para a URL exata, aplica a credencial e devolve a resposta sem expor o token.

### Fixes

- Conversas retomadas no Antigravity e outros clientes ACP recebem as instruções atuais para descobrir ferramentas do Codebrain, inclusive quando a lista está em cache.

## [3.1.6] — 2026-12-14

### Fixes

- O chat registra as respostas do Antigravity mesmo quando o provedor usa o mesmo identificador para o raciocínio e a resposta.

## [3.1.5] — 2026-12-14

### Fixes

- Novas sessões de todos os agentes têm acesso ao sistema local por padrão. A opção em Configurações permite voltar às permissões de pasta de cada agente.
- O Claude Code inicia na primeira mensagem e libera o processo após uma hora de inatividade, preservando a conversa para retomada e mantendo o processo ativo enquanto houver tarefas ou agendamentos.
- O Chrome de scraping fecha após um período sem uso e preserva sessões em uso, inclusive quando a janela está em foco.

## [3.1.4] — 2026-12-14

### Fixes

- Agentes autorizados podem compartilhar o túnel AWS SSM para o mesmo destino e abrir terminais separados. Se a porta local já estiver em uso, o Codebrain escolhe outra e mantém a verificação da chave SSH.

## [3.1.3] — 2026-12-14

### Fixes

- Agentes Codex podem criar e trocar branches diretamente no Git dos repositórios em que têm permissão de escrita.

## [3.1.2] — 2026-12-14

### Fixes

- O chat mostra o nome de quem enviou a tarefa e um resumo que você pode expandir, sem repetir instruções internas.
- Os workers devolvem o resultado ao agente que pediu a tarefa. Atualizações de progresso deixam a tarefa em aberto.
- Ao abrir SSH pelo AWS SSM, o Codebrain avisa assim que detecta uma sessão expirada e verifica as permissões antes de retomar a conexão após o login.

## [3.1.1] — 2026-12-14

### Features

- Teste servidores MCP antes de salvar. Para entrar pelo navegador, escolha Streamable HTTP e deixe o token e os cabeçalhos em branco. A descoberta OAuth aceita servidores com registro dinâmico, PKCE e autorização na mesma origem.
- O formulário corrige links HTTP externos para HTTPS e mantém HTTP em localhost. Você pode cancelar o login, tentar novamente ou desconectar a conta.

### Fixes

- A barra lateral consulta novamente o uso do Claude quando a primeira leitura vem sem percentuais, sem precisar abrir as configurações.
- Feche uma solicitação ou toda a lista de respostas pendentes no chat. As solicitações ocultas permanecem fechadas sem interromper os agentes.

## [3.1.0] — 2026-12-13

### Features

- Em Configurações → Servidores MCP, importe servidores do Claude e do Codex sem sair da aba. Revise a seleção antes de importar. Configurações existentes ficam preservadas.
- Cadastre e teste servidores locais (stdio), Streamable HTTP e SSE. Cole configurações JSON ou TOML e use variáveis de ambiente para as credenciais.
- No chat de um projeto Git local, clique na branch para buscar atualizações, atualizar por fast-forward ou trocar de branch. A troca e a atualização param se houver alterações locais.

## [3.0.4] — 2026-12-13

### Fixes

- Ao pedir para abrir o Chrome, o agente recebe instruções para usar primeiro o navegador nativo do Codebrain, conferir a janela e manter a sessão aberta. Se o UC não iniciar, o agente pode tentar o Chrome via CDP.
- O Codex recebe as instruções do cofre uma vez por configuração de sessão, sem a cópia adicional no início do prompt.

## [3.0.3] — 2026-12-13

### Features

- Verifique o acesso ao GitLab usando um par de variáveis protegidas, como GITLAB_HUBBI_TOKEN e GITLAB_HUBBI_URL. O Codebrain pede autorização para uma consulta direta à API e informa ao agente apenas o resultado.
- Na inicialização, o Codebrain procura skills, definições de agentes e servidores MCP locais do Claude Code e do Codex. Abra Configurações → Importação local para escolher os itens ou dispensar o aviso. Servidores MCP exigem confirmação e entram em novas sessões de chat compatíveis.
- A aba Não lidos mostra um contador e permite marcar todas as conversas como lidas. Respostas concluídas em chats estruturados recebem uma indicação quando chegam fora da conversa em foco.
- Os ajudantes temporários ficam em um grupo recolhível no time de origem ou no fim da lista.

### Fixes

- Os agentes salvos mantêm a posição na barra lateral durante a abertura em segundo plano. O clique abre a conversa sem esperar pelos outros agentes.
- A integração do Claude deixou de copiar a lista de servidores MCP da conta para os arquivos dos projetos.

## [3.0.2] — 2026-12-13

### Features

- Os agentes salvos abrem em segundo plano, um por vez, sem tirar o foco da conversa atual. A fila espera quando há pouca memória livre.
- Mova pastas pela barra lateral ou pelo menu Mover para, inclusive de volta à raiz. As subpastas e os agentes acompanham a mudança.
- Configure o esforço de raciocínio do Codex no agente. O Sol 6.2 usa esforço médio por padrão.
- Em caso de limite de uso ou queda durante uma resposta, o chat estruturado tenta os provedores reserva configurados e preserva a fila. A troca aguarda condições seguras e exige contas conectadas.

### Performance

- Os chats salvos do Codex carregam o processo na primeira mensagem. Após dois minutos ociosos, liberam o processo e retomam a conversa na próxima mensagem.
- A leitura do catálogo de skills agora ocorre em etapas para reduzir pausas na interface.

### Fixes

- A densidade compacta, normal ou ampla agora altera o tamanho das linhas, pastas e avatares na barra lateral.

## [3.0.1] — 2026-12-13

### Features

- Retome conversas por tópico, acompanhe respostas do squad e gerencie a fila de mensagens no chat.
- Ajuste o navegador ao lado da conversa e consulte os elementos da página. O Chrome nativo abre maximizado e acompanha o tamanho da janela.
- Mantenha a economia de tokens no Codex e no Claude Code e use os CLIs instalados no Linux com NVM, FNM ou Snap.

### Fixes

- Verifica a versão na branch antes de iniciar a geração dos instaladores para Windows e Linux.
- Corrige a cópia de pastas entre projetos no Linux e respeita as regras de caminhos de cada sistema nas permissões dos agentes.

## [3.0.0] — 2026-12-13

### Features

- Reorganiza a interface com barra lateral, equipes, projetos e conversas de agentes no padrão do OpenBot.
- Mantém conversas dos agentes após reiniciar e permite começar um novo tópico com o mesmo agente.
- Mostra projeto, atividade, rascunho e prévia das conversas recentes no seletor de tópicos.
- Separa mensagens fixadas por tópico do agente.
- Permite ajustar a largura do navegador ao lado do chat, simular tamanhos de tela e consultar o texto visível.
- Mantém a economia de tokens nas novas conversas do Codex e Claude Code e verifica o tamanho do catálogo MCP sem consumir créditos.
- Adiciona conversa por voz e transcrição local com Whisper, sem chave de API.
- Detecta o Kiro CLI como agente ACP e pré-carrega o catálogo de modelos em segundo plano.
- Importa históricos Claude, OpenClaude e Codex e mostra a origem das cotas na tela de Uso.

### Fixes

- Repete a descoberta de modelos do Kiro se a primeira consulta não retornar o catálogo.
- Evita confundir arquivos do Painel de Controle com o executável do Whisper no Windows.
- Mantém as mensagens em fila quando a sessão do agente termina e limita Rotinas e Findings ao projeto selecionado.
- Conserva a fila durante uma nova tentativa de conexão e entrega os avisos pendentes dos agentes antes da próxima mensagem do usuário.
- Separa esperas simultâneas de agentes e distingue o fim do prazo da conclusão do trabalho.
- Usa o projeto da conversa ao registrar mensagens entre agentes e retoma a sessão de cada tópico.
- Abre o Chrome nativo maximizado por padrão, acompanha o tamanho da janela e corrige atalhos e preenchimento de formulários.
- Localiza CLIs instalados pelo usuário no Linux e recupera o histórico do Claude em projetos abertos por links simbólicos.

## [2.0.16] — 2026-12-01

### Fixes

- Inclui a correção da falha de renderização no menu de detalhes do terminal.

### CI/CD

- Separa os diretórios de checkout dos jobs concorrentes no runner Docker.

## [2.0.15] — 2026-12-01

### Fixes

- Corrige uma falha de renderização ao abrir os detalhes do terminal quando há cliques enfileirados.

## [2.0.14] — 2026-12-01

### Fixes

- Corrige encaminhamentos SSH e valida a configuração para evitar túneis adicionais não solicitados.
- Preserva sessões SSM existentes após falha de verificação e identifica panes SSH reutilizados.
- Permite entrada interativa explícita em SSH do responsável, preservando as verificações de segurança.
- Orienta o uso de HTTP sem navegador e informa falhas de conexão de forma clara.
- Corrige a verificação sintática do bundle MCP durante o build.

## [2.0.13] — 2026-11-26

### Features

- Mantém o túnel AWS SSM aberto em segundo plano, independente do terminal, e o reabre sozinho quando a AWS o derruba.
- Abre o login SSO no navegador quando a sessão AWS expira durante uma conexão pedida.
- Permite várias sessões SSH no mesmo host SSM e reconexão pelo agente chamando access_ssh_open novamente.

## [2.0.12] — 2026-11-24

### Fixes

- Permite importar uma vez os parâmetros de um launcher AWS SSM para que agentes abram os túneis dos hosts correspondentes com o perfil AWS CLI autenticado.
- Tenta novamente quando a instância está temporariamente desconectada e informa erros de autenticação, permissão, plugin e porta local.

## [2.0.11] — 2026-11-18

### Features
- Integra a CLI Antigravity como harness detectável nativo com suporte aos modelos Gemini 4 Carbon e Gemini 3.8 Flash.
- Arquitetura Universal de Harness Drivers para padronizar adaptadores de protocolo (MiMo, OpenAI, Anthropic, Gemini, Grok, Kiro, Codex, Claude).
- Orquestração multi-agente com persistência durável no memoryStore para handoffs e mensagens entre panes sem perda de evidências.

### Fixes
- Elimina travamento ao abrir panes (Kiro, Claude, Codex, Antigravity) através de indexação lazy de skills e otimização da leitura do catálogo com cache em memória.
- Remove provider legado gemini-cli e corrige a resolução de modelos por provider compatível.

## [2.0.10] — 2026-11-17

### Features
- Adiciona o Diário neural do GitLab: conecta gitlab.com ou GitLab self-hosted por personal access token, guardado cifrado no chaveiro do sistema e nunca devolvido à interface.
- Resume diariamente, em linguagem natural, todos os commits do dia (git inteiro ou só os do usuário), com harness e modelo padrão escolhidos: Claude CLI, Codex CLI ou providers de API nos formatos OpenAI e Anthropic.
- Desenha um mapa neural radial do dia com projetos, temas e arquivos, com zoom, arrasto e detalhes de commits e autores.
- Mostra o diário em uma aba no Início, ao lado do escritório, além da Central e de um atalho em Configurações.
- Agenda o resumo diário e recupera os dias em que o app ficou fechado.

## [2.0.9] — 2026-11-13

### Fixes
- Reconhece prompts SSH após saída sem quebra de linha, preservando a identificação do dono do terminal.
- Permite ao dono do pane cancelar heredocs incompletos com Ctrl+C e limpar texto pendente com Ctrl+U, sem liberar escrita em processos ocupados ou terminais somente leitura.

## [2.0.8] — 2026-11-12

### Fixes
- Encerra as árvores de processos dos terminais antes de iniciar a instalação da atualização no Windows.
- Evita instalações duplicadas e trata falhas do instalador sem deixar o reinício travado.

## [2.0.7] — 2026-11-12

### Features
- Adiciona escritório em pixel art na página inicial e como pane, com uma sala por workspace e agentes interativos.
- Mostra atividades dos agentes e anima encontros ao trocar mensagens entre panes.

### Fixes
- Integra panes de escritório ao ciclo de vida, diagnósticos e seleção de agentes.
- Inclui os assets e créditos do escritório na distribuição.

## [2.0.6] — 2026-11-11

### Melhorias e correções
- Adiciona ferramenta de encaminhamento SSH com hosts autorizados no cofre e portas restritas ao loopback.
- Permite abrir outra sessão SSH quando solicitada, sem encerrar a sessão existente.
- Reconhece prompts repetidos e permite sair de paginadores conhecidos do systemctl sem liberar terminais ocupados.

## [2.0.5] — 2026-11-11

### Correções
- Permite encerrar com `q` o paginador de `git diff` em terminal SSH próprio, preservando as proteções de escrita.

## [2.0.4] — 2026-11-11

### Melhorias e correções
- Fecha terminais solicitados por MCP também na interface e informa falhas de encerramento.
- Reutiliza sessões SSH existentes e distingue abertura do terminal de autenticação concluída.
- Permite configurar túneis AWS SSM automáticos por host e iniciar o login SSO pela Central ou MCP.

## [1.15.5] — 2026-07-22

### Fixes
- OpenRouter pricing no +shell menu mostrava $0.00 — preços eram USD/token, agora convertidos para USD/1M tokens antes de exibir

## [1.15.4] — 2026-07-22

### Fixes
- OpenRouter + Claude Code CLI: modelos não-Anthropic (moonshotai/kimi-k3, etc.) não passam mais `--model` para o CLI — evita billing errado (antes cobrava claude-sonnet-4-5 em vez do modelo selecionado). O `ANTHROPIC_DEFAULT_SONNET_MODEL` carrega o modelo real direto ao OpenRouter

## [1.15.3] — 2026-07-22

### Fixes
- OpenRouter + Claude Code CLI: modelos não-Anthropic (moonshotai/kimi-k3, google/*, meta-llama/*, etc.) agora funcionam via Claude Code usando `claude-sonnet-4-5` como placeholder local e `ANTHROPIC_DEFAULT_SONNET_MODEL` com o modelo real
- OpenRouter + Claude Code CLI: `ANTHROPIC_BASE_URL` agora sem `/v1` (Claude Code appende sozinho, evitando `/v1/v1/` duplicado)
- Health check: URL `/v1` duplicada corrigida para todos providers openai-compat via `stripV1Suffix()`
- Health check: OpenRouter pula listagem de modelos (400+ modelos) e usa `openai/gpt-4o-mini` como fallback
- ProviderForm: removido `useEffect` que forçava `host: "openclaude"` para OpenRouter, permitindo Claude Code CLI
- ProviderForm: opção "Claude Code" agora visível para providers OpenRouter com label correto
- `resolve-spawn-target`: quando `preferredAgent=claude` e provider é OpenRouter, usa `agent=claude` corretamente
- `pane-spawn`: OpenRouter não mais força `openclaude` quando `provider.type=openai-compat`

## [1.15.2] — 2026-07-16

### Features
- OpenRouter model picker with search, multi-select, and public catalog fetch (289 MCP tools)

### Fixes
- mergeModels now respects user-edited models for existing providers (no more template override)
- Auto-fetch no longer overrides model edits when saving existing providers
- Claude Code host disabled for OpenRouter (only works with Anthropic-compat providers)
- Force OpenClaude when host=claude but provider is not anthropic/mimo/oauth
- Improved OAuth warning message (accurate per provider type)
- × button for removing models now visible (was gray-700 on black)

## [1.15.1] — 2026-07-06

### Features
- Real token counting from Claude Code JSONL session files with USD cost badge per pane
- Orchestrator panes show Σ mission total (sum of all workers' tokens + cost)
- LibreWizard expanded to 6-step flow with model selection per worker
- Terminal Alt+Click cursor jump and paste queue with Esc cancel
- OpenRouter and Fireworks.ai providers added with accurate pricing in cost-tracker

### Fixes
- Removed all audio/voice/Gemini Live code (BrainVoiceOrb, register-voice, register-gemini-live)
- AppHeader cleaned of BrainVoiceButton and orbVisible references

## [1.15.0] — 2026-07-05

### Features
- Proactive shared memory: new `memory_digest` MCP tool (290 total) returns everything other agents did since your last turn (memories, handoffs, file changes), with per-agent `last_seen_ts` tracking
- Auto-handoff to memory: every `handoff_submit` now writes a searchable episodic memory so any agent can find a worker's result via `memory_search`
- Libre Mode redesigned as orchestrator + workers: pick the orchestrator model and how many workers (with their own models); the orchestrator spawns with `role: orchestrator` and is aware of its workers via `SQUAD_WORKER_IDS`

### Fixes
- MCP failed to start (`Cannot find module '../context'`) — removed a runtime `require` that the bundler could not resolve after flattening
- Loop-detector warnings leaked into the user's terminal input — warnings now go to the agent inbox, and idempotent read-only tools (digest/search/status polling) are whitelisted so they never false-positive
- Orchestrators spawned from the UI (Libre/Squad) showed the WORKER badge — `actorRegister` now persists `role`, and UI spawns register their role in the actor registry
- Removed the Jarvis module and Guided Onboarding entirely (backend, frontend, menus, MCP tools)

## [1.14.0] — 2026-07-04

### Features
- Mission-scoped orchestration: `mission_context` auto-discovery, roles persisted in the actor registry, and a mandatory mission task board (kanban) that the Tasks panel now reads
- Role badge in the terminal header (Orchestrator / Worker) with live updates
- Agent/CLI preferred selector — Settings section + header control; used as tie-breaker across all spawn paths (including MCP `pane_spawn`)
- Silent worker watchdog — the mission's orchestrator is notified in the background when a worker stalls or exits, without touching the user's input
- Idle-worker reuse: `worker_find_idle` + spawn now reuses an available idle worker of the same model instead of spawning a new pane
- Orchestrator-as-coordinator guardrails (delegate-first, cost-aware, requires double confirmation to execute directly)
- Unified top header: shared Providers / Preferred Agent / Squad controls across Home and Workspace, grouped into a compact menu in the workspace bar so tabs stay visible
- New Codebrain brand assets (icons, logo, wordmark) and primary color refresh to #5855e5

### Fixes
- Files panel showed "empty" — corrected the `files:list` IPC contract
- Terminal text selection misaligned — migrated app zoom to native `setZoomFactor`, removing the coordinate hacks
- Statusline showed `v?` / `MCP 0 tools` in freshly opened workspaces — real version + tool count now synced (265 tools) and provisioned per workspace

## [1.13.0] — 2026-07-03

### Fixes
- **fix: spawn system — worker config injection, role mapping, OpenRouter routing, duplicate guard** — orchestrator now receives worker config (providerId, model) in system prompt instead of invisible env var; workers get correct role (ui-tester prompt); OpenRouter google/* models route via OpenAI adapter; duplicate guard checks provider/model, not just label
- **fix: React getSnapshot infinite loop and duplicate key warnings** — stable empty array references in Grid.tsx and MissionSidebar.tsx Zustand selectors; deduplicate registryIndex by id in SettingsPage marketplace

## [1.12.4] — 2026-06-29

### Fixes
- **fix: Node.js 24 compatibility** — `node:` prefix for built-in modules, SEA `.exe` detection, and settings file passing via environment variable instead of argv (avoids ESM loader errors)
- **fix: clipboard IPC consistency, right-click selection loss, and text loop terminal noise** — unified clipboard handling across IPC boundaries, prevented right-click from clearing text selection, suppressed noisy loop detection output in terminal

### Other
- **chore: cleanup temp scripts on PtyManager startup** — removes leftover temp files from previous sessions

## [1.12.3] — 2026-06-24

### Fixes
- **fix: ERR_UNKNOWN_FILE_EXTENSION no Windows com NVM** — quando `where claude` retorna `claude.exe` diretamente (NVM), o arquivo pode ser um wrapper Node.js sem header PE32 MZ. O Codebrain agora detecta isso antes do branch `.cmd/.bat`, e redireciona para: (1) shim `.cmd`/`.bat` na mesma pasta, (2) script `.js` via `node`, evitando o crash do ESM loader no Node.js v24.

## [1.12.2] — 2026-06-24

### Fixes
- **fix: Windows .exe shim detection** — ao resolver binários no Windows, verifica magic bytes MZ antes de usar o `.exe`. CLIs instalados via NVM (ex: `@anthropic-ai/claude-code`) geram `claude.exe` que é um wrapper Node.js sem header PE32 — usá-lo diretamente causava `ERR_UNKNOWN_FILE_EXTENSION` no ESM loader. Agora o Codebrain pula para o Step 2 (shim `.cmd`) nesses casos.

## [1.12.1] — 2026-06-21

### Fixes
- **fix: pane_write usa bracketed paste** — preserva formatação multi-linha (antes sanitizava `\n` → espaço, colapsando prompts em uma linha só)
- **fix: handoff_submit auto-notifica orquestrador** — `pokeOrchestrator` injeta `[squad] Worker X finished` diretamente no PTY do orquestrador via Promise chain serializada (500ms + 350ms delay), eliminando necessidade de polling manual
- **fix: pane_send_message type="task" acorda o receptor** — agora usa `pane_write` com submit=true para tasks; outros types continuam como banner silencioso sem interromper
- **fix: idle broadcast removido** — `sendAgentNotification` em `pane_spawned`, `pane_exited`, `memory_write`, `file_write` e `idle` removidos — eram fonte primária de loops entre agentes
- **fix: loop detector não dispara em orquestrador** — text loop e step signature detectors agora pulam panes com role="orchestrator" (falso positivo durante multi-step orchestration)
- **fix: threshold do loop detector** — 3 → 5 outputs idênticos consecutivos + janela de comparação 200 → 400 chars
- **new: pane_wait_many** — novo tool que bloqueia até any/all workers ficarem idle ou submeterem handoff, com suporte a matchStrings. Elimina polling manual de múltiplos workers (262 total MCP tools)
- **new: WORKER_CONTRACT_FOOTER** — appendado automaticamente em todo pane_write de task (>80 chars) instruindo worker a chamar handoff_submit como última ação

## [1.12.0] — 2026-06-17

### Features
- **SQLite-backed browser request logger**: New `request-logger.js` module that auto-intercepts and persists ALL HTTP requests to SQLite for scraping analysis
- **5 new MCP tools for browser requests**: `browser_requests_log` (query all captured requests with filters), `browser_requests_search` (full-text search across request/response bodies), `browser_requests_stats` (statistics by method, status, top sites), `browser_requests_export` (JSON/CSV export), `browser_requests_clear` (clear log)
- **CDP request interception improvements**: Enhanced `cdp-client.js` with better request capture and forwarding
- **261 total MCP tools** (was 244)

## [1.11.3] — 2026-06-17

### Fixes
- **Auto-repair stale MCP paths in `~/.claude.json`**: On every startup, scans all per-project `mcpServers` entries and fixes the known `resources\resources\mcp-stdio` double-path bug (17 affected projects). Also detects any path pointing to a non-existent file and replaces with the correct stdio path. Prevents "MCP failed" error when opening Claude Code in any project.

## [1.11.2] — 2026-06-17

### Fixes
- **MCP server crash on startup**: `auto-memory-handlers.js` comment contained `*/` inside glob pattern `*/memory/*.md` which JS parser interpreted as end-of-comment, leaving bare `memory;` statement → ReferenceError crash. Fixed by converting to line comments.
- **MCP stale path bug**: `~/.mcp.json` and `~/.claude.json` project entries kept pointing to non-existent `resources/packages/mcp/stdio.js` instead of `resources/mcp-stdio/stdio.cjs`. Root cause: `setupClaudeIntegration()` returned early in dev mode (missing `electron/.claude/` dir), so `~/.mcp.json` was never updated; `refreshAllWorkspaces()` only checked `!existing.command` (not path correctness), so stale entries persisted forever.
- **`getStdioPath()` unreliable `__dirname` in dev mode**: electron-vite resolves `__dirname` differently than expected, producing paths like `Desktop/resources/...` (missing `/codebrain/`). Fixed to use `app.getAppPath()` which always returns the correct project root.
- **`~/.mcp.json` update moved before early return**: Step 0 (write `~/.mcp.json`) now runs before the `bundledDir` existence check, ensuring the MCP config is always updated even when `electron/.claude/` doesn't exist in dev mode.

## [1.11.1] — 2026-06-17

### Fixes
- MCP auto-detection: workspace `.mcp.json` now uses stdio transport (was streamable-http, broke standalone Claude Code)
- `ensureClaudeSettings` now runs on app startup (was only called when spawning panes, leaving workspace settings stale)
- `refreshAllWorkspaces` writes stdio in `.mcp.json` and `~/.claude.json` projects (HTTP kept for OpenClaude/Gemini/Codex/Kimi configs)
- Workspace `.claude/settings.json` synced with correct version + 250 MCP tools on every app start

### Other
- 250 total MCP tools (was showing 172 in global settings)

## [1.11.0] — 2026-06-16

### Features
- **Semantic Hash Embeddings** — 384-dim dense vectors replace TF-IDF for knowledge graph similarity (packages/memory/vector-store.js)
- **Auto-Memory Bridge** — import ALL Claude Code project memories (~/.claude/projects/*/memory/*.md) into SQLite for cross-project knowledge (packages/memory/auto-memory-bridge.js)
- **Short-term Pattern Promotion** — session-level patterns auto-promote to long-term after 3 uses + 0.6 quality (packages/memory/store.js)
- **Intelligence Pipeline** — full RETRIEVE→JUDGE→DISTILL→CONSOLIDATE pass via `intelligence_consolidate` MCP tool
- **Security Scanner** — automated secret detection (passwords, API keys, tokens) + vulnerability scanning (SQL/command injection, eval) via `security_scan` MCP tool
- **19 Agent Prompts** — specialized roles: code-analyst, security-auditor, performance-engineer, api-designer, test-generator, database-optimizer, refactor-specialist, system-architect, ci-pipeline-builder, dependency-auditor, bottleneck-analyzer, migration-planner, tech-lead, readme-writer, docker-optimizer, lint-fixer, tech-researcher, changelog-generator, competitor-analyzer
- **20 Slash Commands** — discoverable via /command syntax: squad, memory, security, pattern, agent, task, system, coordination
- **Statusline Auto-Detection** — auto-reads version from package.json and counts MCP tools from index.js when settings.json has stale values

### MCP Tools — 250 total (was 244)
- `mcp__codebrain__memory_import_claude` — import Claude Code memories cross-project
- `mcp__codebrain__memory_bridge_status` — auto-memory bridge status
- `mcp__codebrain__memory_scan_claude` — scan available memory files without importing
- `mcp__codebrain__security_scan` — scan workspace for secrets and vulnerabilities
- `mcp__codebrain__security_status` — last scan result
- `mcp__codebrain__intelligence_consolidate` — full intelligence pipeline pass

### Changes
- Tool group reclassification: session_advanced (7), memory_advanced (4), mission (5) promoted to essential (always-on)
- Knowledge graph now uses semantic-hash embeddings by default (was TF-IDF)
- EmbeddingService LRU cache increased to 2000 entries

## [1.10.7] — 2026-06-17

### Fixes
- Browser: fixed `pageTarget` scope bug in CDP client connect function
- Browser: Chrome without CDP now auto-kills and relaunches with CDP enabled
- Browser: removed webview fallback — CDP (native Chrome) is now required for all browser commands

## [1.10.6] — 2026-06-17

### CI/CD
- GitHub mirror: auto-sync from GitLab to GitHub on every push
- GitHub Releases: auto-upload AppImage, deb, exe to GitHub Releases on tags
- Pipeline cleanup: fixed YAML syntax, jq dependency removed

### Marketplace
- New "Marketplace" section in Settings with catalog browsing
- Search, filter (All/Agents/Skills), install/remove 1-click
- Local filesystem scan for installed skills
- GitLab API integration with Cloudflare fallback

## [1.10.2] — 2026-06-16

### Features — 25 MiMo-Code Features Ported
- **Session Compaction** — LLM-based summarization when context pressure is high
- **Goal/Judge System** — independent judge evaluates if autonomous work is truly done
- **Session Snapshots** — revert workspace to any previous state
- **Checkpoint Writer** — 11-section structured checkpoints with validation
- **Checkpoint Validation** — 13 rules, per-section token budgets, spillover files
- **Cross-Session History** — FTS5 search across ALL conversation history with BM25
- **LSP Integration** — 12 semantic code navigation tools (goToDefinition, findReferences, hover, etc.)
- **Text Loop Recovery** — progressive recovery prompts for stuck agents
- **Step Classification** — classify steps (final/continue/filtered/think-only/invalid/failed)
- **Max Mode** — Best-of-N: N parallel candidates, judge selects best
- **Compose Mode** — specs-driven workflow: plan → execute → test → debug → verify → merge
- **Plan Agent** — read-only mode for code exploration before implementation
- **Question Tool** — structured user interaction with predefined options
- **Multi-Edit** — batch multiple edits on a single file in one call
- **Provider-Specific Prompts** — model-optimized prompts per family (Claude, Gemini, GPT, MIMO)
- **Task Gate Pre-Stop** — checks incomplete tasks before allowing agent to stop
- **Memory Path Guard** — validates memory write paths against allowed scopes
- **Actor Return Header** — structured status/summary/files/findings parsing
- **Actor Lifecycle** — ephemeral vs persistent workers
- **Instruction File Hierarchy** — AGENTS.md/CLAUDE.md discovery walking up directories
- **Subagent Progress Checker** — validates progress documentation before termination
- **Enhanced Loop Detection** — key-order-independent signatures via stableStringify
- **Bus Event System** — typed event bus for subsystem decoupling
- **Actor Orphan Recovery** — marks stale actors on startup
- **Checkpoint Splitover** — splits over-budget checkpoints into spillover files

### Tool Classification
- 20 essential tools (always enabled)
- 30 on-demand tools in 3 groups: session_advanced (7), lsp (12), workflows (11)

## [1.10.0] — 2026-06-16

### Features
- Ported 8 MiMo-Code features (Phase 1-3):
  - FTS5 Memory Search with BM25 ranking
  - Actor Stuck Detection (60s scanner)
  - Repeated-Step Loop Detection
  - Context Pressure Levels (0-3)
  - Budgeted File Read (token-aware)
  - Memory Auto-Pruning (7-day cleanup)
  - Task Tree Structure (hierarchical IDs)
  - Auto-Dream + Auto-Distill

## [1.9.5] — 2026-06-16

### Features
- Auto-download portable Chromium on first browser_launch
- Bundle portable Chromium for offline browser automation
- Fix CDP detection with Brave on port 9222

## [1.9.4] — 2026-06-16

### Features
- Actor registry with persistent SQLite storage
- Provider host fix for MiMo Claude
- ProviderList key fix

## [1.9.3] — 2026-06-15

### Features
- Health endpoint (`/api/health`)
- Server shutdown race condition fixes

## [1.8.x] — 2026-06

### Features
- Mission system (create, switch, archive)
- Desktop notifications on task complete
- CLI auto-install (OpenClaude, Claude, Codex, Gemini)
- Discord Rich Presence
- Session export (Markdown/JSON)
- Session history (SQLite-backed)
- Token cost tracking (140+ models)
- Voice input (Groq Whisper)
- Skills marketplace
- Knowledge graph with PageRank
- Pipeline coordination (fan-out/fan-in)
- Background workers (7 daemons)
- Consensus protocols (Raft, PBFT, Gossip)
- Browser automation (60 CDP tools)

## [1.7.x] — 2026-05

### Features
- Discord RPC integration
- Layout redesign
- Notifications system
- Skills marketplace
- Session export and history

## [1.6.x] — 2026-05

### Features
- Settings page migration
- Session restore
- GitLab pipeline CI/CD

## [1.5.x] — 2026-05

### Features
- Multi-agent squad orchestration
- Shared memory (SQLite)
- Pattern learning
- Trajectory tracking
- Lifecycle hooks

---

For full details, see [releases on GitLab](https://gitlab.com/maikeofc18/codebrain/-/releases) or [GitHub Releases](https://github.com/devmkpro/codebrain/releases).
