# Fase 3 da Apuração Assistida da CBS: contratação, precificação e contador

Decisões aprovadas em 22/12/2026, como recomendadas, sem chamado (Melhoria interna: fase 3 da Apuração Assistida da CBS).
Etapas anteriores: Créditos de CBS/IBS (`creditos_cbs_ibs.md`), Débitos de CBS (`debitos_cbs.md`), DARF da CBS
(`darf_cbs.md`), Pagamentos de CBS (`pagamentos_cbs.md`), Painel da CBS (`painel_cbs.md`), credencial e validação
(`credencial_cbs.md`), monitor interno (`monitor_cbs.md`) e e-mail dos alertas (`email_alertas_cbs.md`).

## Decisões

| # | Decisão |
|---|---|
| 1 | Cobrança por raiz de CNPJ monitorada (não por filial). |
| 2 | Contratação no cadastro da empresa na Xkey (módulo "Apuração CBS", chave `apuracao_cbs`, na lista `modulos` devolvida na consulta do CNPJ do login); a API confere a raiz contratada; `CBS_LIBERADO` fica só como chave geral de emergência do servidor. |
| 3 | Empresa sem contrato: as telas continuam no menu, com a explicação do recurso e "Falar com a Xkey"; as buscas na Receita ficam bloqueadas (os dados já importados continuam consultáveis). |
| 4 | Cliente piloto usa sem custo; prazo de teste e preço são decisão comercial. |
| 5 | Exportação do Monitor da CBS com a quantidade de documentos por mês de cada raiz (dado para o comercial precificar). |
| 6 | Contador atendido dentro do SAX de cada cliente; portal do escritório decidido depois do piloto. |
| 7 | Perfil pronto "Contador (CBS)": grupo de usuários com as permissões de consulta e relatórios da CBS (sem gravar nem gerar DARF), aplicado pelo caminho existente (grupo no colaborador + importar permissões do grupo). |
| 8 | Credencial gerada pelo contador como procurador: já coberto. |
| 9 | IBS não é construído antes de o Comitê Gestor publicar a API. |
| 10 | Monitor fiscal acompanha as publicações do CGIBS (já coberto pelas fontes cgibs-* do saxweb-ia). |
| 11 | Linha no Painel da CBS: "A conferência cobre a CBS; o IBS entra quando o Comitê Gestor publicar a API." |
| 12 | Primeira apuração com efeito: janeiro/2027 (2026 é informativo, art. 464 do Decreto 12.955/2026); meta de clientes liberados até 31/01/2027. |
| 13 | Troca do endereço da Receita (produção definitiva) por configuração da API, sem nada para o cliente fazer; monitor fiscal acompanha a documentação da apuração da CBS (feito no saxweb-ia). |
| 14 | Novidade e post "CBS em 2027: o que muda" em janeiro. |
| 15 | Cláusula de contrato ("ferramenta de conferência, não substitui a apuração nem a contestação") redigida para o jurídico revisar. |
| 16 | Sem webhook. |

## Implementação (API, ramo `tarefa/fase3-cbs`)

### Contratação por raiz (decisões 1 a 3)

`services/fiscal/credito_ibscbs/licenca.js` é o único lugar que decide se uma raiz está contratada:

1. `APURACAO_CBS_ATIVO` (S/N) da empresa no `.env` (`EMPRESA_<PREFIXO>_APURACAO_CBS_ATIVO`, depois `APURACAO_CBS_ATIVO`)
   decide quando informada: demo, desenvolvimento, banco único e casos combinados com a Xkey. Valor vazio é como não
   informado (passa para a próxima);
2. sem a variável, a raiz é contratada quando a Xkey devolve o módulo `apuracao_cbs` na consulta do CNPJ
   (`services/geral/empresa_cnpj.js` `localizar`, com o cache de 10 minutos de lá): primeiro o CNPJ do login (quando a
   raiz é a mesma), depois os CNPJs das filiais da raiz em `principal.empresas`. CNPJ que a Xkey não conhece (404, CNPJ
   inválido, empresa de outro servidor) conta como sem contrato, sem erro;
3. banco único (`MULTI_EMPRESA=N`) e empresa fora da Xkey: só a variável; sem ela, sem contrato.

O resultado de cada raiz fica 5 minutos em memória por empresa (somado ao cache da consulta do CNPJ, a contratação feita
na Xkey vale em até ~15 minutos). Xkey fora do ar sem nenhum CNPJ contratado: "não foi possível conferir" (1 minuto no
cache), e a busca não sai (503 com `licenca_indisponivel: true`). Na maior parte das vezes o cache do `localizar` evita
esse caso (ele devolve os últimos dados quando a Xkey cai).

Funções: `contratada(raiz)` (bool), `conferir(raiz)` (`{ contratada, origem, falha }`), `exigir(raiz, { Erro })` e
`situacao()`.

**Onde confere** (depois de `cliente.liberado()`, a chave geral `CBS_LIBERADO`, e antes de gravar qualquer coisa):

| Chamada | Arquivo | Sem contrato |
|---|---|---|
| Buscar créditos (manual e automática) | `credito_ibscbs/receita.js` `solicitar` | 403 `ErroCredito` |
| Buscar débitos | `debito_cbs/receita.js` `solicitar` | 403 `ErroDebito` |
| Buscar pagamentos e recolhimentos | `pagamento_cbs/receita.js` `solicitarApi` | 403 `ErroPagamento` |
| Gerar DARF (PCONT e RAD) | `darf_cbs/receita.js` `pedir` | 403 `ErroDarf` |
| Testar credencial (gravada ou digitada) | `credencial_cbs/teste.js` `testarRaiz` | 403 `ErroCredencial` |
| Validar integração | `credencial_cbs/validacao.js` `iniciar` | 403 `ErroCredencial` |
| Gravar credencial | `credencial_cbs/gravacao.js` | grava **sem o teste** (o teste chama a Receita), com o aviso do contrato |

Resposta: `403 { message: 'A Apuração assistida da CBS não está contratada para o CNPJ 11.222.333. Fale com a Xkey para
contratar.', erros: [...], licenca: false }`. Os controllers de créditos, débitos, pagamentos e DARF repassam `licenca`
e `licenca_indisponivel`.

**Decisão desta implementação: o que já foi pedido continua.** A conferência das solicitações já feitas (situação e
download dos tíquetes de créditos, débitos, pagamentos e DARF, rotina de 5 minutos e "Verificar") e o andamento de uma
validação já iniciada não exigem o contrato: o que a Receita já preparou (ou o DARF já pago) não se perde se o contrato
acabar no meio. Só as solicitações novas são bloqueadas.

**Rotinas**: a busca diária de créditos (05:40), de débitos (05:50) e de pagamentos (06:00), a nova tentativa das 12:00
e 18:00 do painel e os avisos de lacuna das 07:30 pulam a raiz sem contrato em silêncio (sem aviso no sino e sem
e-mail), com uma linha no console nas buscas diárias. Raiz pulada não grava tentativa: não conta na cota nem aparece como
falha no painel.

**Tela**: `GET /painel_cbs/licenca` (só o login, sem permissão própria: devolve só as raízes de CNPJ da empresa e se cada
uma está contratada) responde `{ data: { contratada, raizes: [{ raiz, contratada }], mensagem } }`; `mensagem` é o texto
para a tela sem contrato (null quando há contrato). O `GET /painel_cbs` traz o mesmo objeto em `data.licenca`. Falha ao
conferir nunca derruba a tela (vem `contratada: false` com a mensagem de não conferido).

### Números para precificar (decisão 5)

Leitura do monitor (`services/fiscal/monitor_cbs/leitura.js`), por raiz:

- `contratada`: `S`, `N` ou `null` (a Xkey não respondeu). Na leitura do monitor a consulta do CNPJ passa pela fila
  espaçada do monitor (1,2 s entre consultas à Xkey);
- `documentos`: `{ mes_anterior, mes_atual: { periodo (AAAA-MM), creditos, debitos, quantidade } }` — documentos
  distintos com a posição da Receita no **mês de apuração** (`credito_ibscbs_oficial.PERIODO`, só CBS, e
  `debito_cbs_oficial.PERIODO`), contados por raiz. Escolhido por período de apuração (e não pela data da busca) porque as
  buscas se sobrepõem (janela de 8 dias) e contariam o mesmo documento várias vezes. Só contagens: nunca valores nem
  números de nota (regra do monitor). Sem o script dos débitos, `debitos` fica 0.

Exportação (XLSX/CSV), três colunas novas no fim: **Apuração CBS contratada** (Sim, Não ou Não conferido),
**Documentos mês anterior** e **Documentos mês atual** (créditos + débitos). Com uma raiz, o valor direto (número, para
somar na planilha); com várias, `raiz: valor` separados por ` | `, como as colunas de credenciais e buscas. A separação
créditos/débitos fica no JSON.

Classificação (`regras.js`): credencial gravada numa raiz sem contrato gera o motivo informativo "Credencial gravada sem
contrato da Apuração CBS" (com a raiz quando há várias), **sem mudar a situação** (não vira "Ação da Xkey": o assunto é
comercial). Nessa raiz, busca parada ou desligada também não conta como "Ação do cliente", porque o bloqueio é de
propósito. `contratada` nulo (não conferido) ou ausente (leitura antiga) vale como contratada, para não esconder
problemas reais.

### Endereço da Receita configurável (decisão 13)

`credito_ibscbs/cliente.js`: `CBS_CAMINHO_PRODUCAO` e `CBS_CAMINHO_PRODUCAO_RESTRITA` trocam o caminho de cada ambiente
(padrão `apuracao-cbs/v2` e `prr-apuracao-cbs/v2`). Aceita só letras minúsculas, números, `-` e `/` (sem `..`, `//` nem
barra no início; a barra final é tirada); inválido vale o padrão e vai uma vez para o console. `CBS_URL_API` segue como
estava (servidor; vazio = `api.receitafederal.gov.br`).

### Grupo "Contador (CBS)" (decisão 7)

`scripts_banco/script_contador_cbs.sql` (depois do `script_painel_cbs.sql`; reexecutável) cria o grupo de usuários
"Contador (CBS)" em `principal.grupo_usuario` quando não há nenhum com essa descrição (sem diferenciar maiúsculas) e as
permissões dele em `principal.permissoes_grupo_usuario`, só as que existem em `permissoes_funcoes`:

| Código | Tela | Função |
|---|---|---|
| 1052.01 | Créditos de CBS/IBS | Consultar |
| 1052.05 | Créditos de CBS/IBS | Relatórios |
| 1060.01 | Débitos de CBS | Consultar |
| 1060.04 | Débitos de CBS | Relatórios |
| 1063.01 | Pagamentos de CBS | Consultar |
| 1063.04 | Pagamentos de CBS | Relatórios |
| 1064.01 | Painel da CBS | Consultar |

Conferido nos scripts da CBS: não há outra função só de consulta ou relatório. Ficam de fora 1052.02 (Buscar na Receita),
1052.03 (Importar arquivo), 1052.04 (Marcar sem direito), 1052.06 (Configurar credencial — a credencial gerada pelo
contador como procurador é gravada por quem tem a função, decisão 8), 1052.07 e 1060.05 (DARF), 1060.02, 1060.03
(Justificar divergência), 1063.02 e 1063.03 (Ligar e desligar título). Os PDFs dos DARFs já gerados abrem com 1052.01 e
1060.01, e o e-mail dos alertas no Painel com 1064.01.

O colaborador recebe no SAX Web pelo botão "Aplicar permissões de um grupo" da tela Configurar Permissões
(front `general/collaborators/permissions`: marca na árvore as permissões do grupo, `GET /grupo_usuario/:id`, e o Salvar
grava com o log de sempre; o SAX Web não tinha como aplicar um grupo, só o desktop, pelo `GET /permissoes/importar/:id`). Versão do desktop: `scripts_banco/versao_sax/script_contador_cbs.sql` (**4.4.7.3**, id 3501),
testada com `testar_script_desktop.sh` (duas rodadas sem erro). Aplicado no demo local (`demo_*`) duas vezes: grupo 13
com as 7 permissões. O demo recriado do zero (`demo/recriar.sh`) não aplica scripts: rode o script de novo para os
prints.

### Variáveis novas

| Variável | Para quê |
|---|---|
| `APURACAO_CBS_ATIVO` / `EMPRESA_<PREFIXO>_APURACAO_CBS_ATIVO` | S/N no lugar do módulo da Xkey (demo: `S` em `demo/subir.sh`) |
| `CBS_CAMINHO_PRODUCAO` | caminho da API da CBS na produção (padrão `apuracao-cbs/v2`) |
| `CBS_CAMINHO_PRODUCAO_RESTRITA` | caminho da API da CBS na produção restrita (padrão `prr-apuracao-cbs/v2`) |

### Fora da API

Decisão 11 (linha do IBS no Painel), as telas sem contrato com "Falar com a Xkey" (decisão 3), a novidade e o post de
janeiro (decisão 14), a cláusula de contrato (decisão 15) e o cadastro do módulo "Apuração CBS" na Xkey ficam no front,
na wiki, no jurídico e no saxwebv2.

### Testes

`test/fiscal/licenca_cbs.test.js` (variável S/N, módulo pelo CNPJ do login e por filial, CNPJ desconhecido, banco único,
Xkey fora do ar, 403 em créditos, débitos, pagamentos, DARF, teste e validação da credencial, rotinas pulando a raiz e a
rota `/painel_cbs/licenca`), `test/fiscal/credito_ibscbs_caminho.test.js` (caminhos), e os do monitor
(`monitor_cbs.test.js`, `monitor_cbs_servico.test.js`) e da credencial (`credencial_cbs.test.js`, gravação sem contrato).
