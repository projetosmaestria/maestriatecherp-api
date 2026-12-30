# CLAUDE.md

Este arquivo fornece orientações ao Claude Code (claude.ai/code) ao trabalhar com código neste repositório.

## Visão geral do projeto

"SaxWeb" — uma API REST em Node.js/Express (`nodejs-express`) que sustenta o sistema ERP Xkey (vendas, compras, financeiro, produção/PPCP, endereçamento). Ela se comunica com um backend MySQL dividido em cinco bancos de dados separados via Sequelize, e gera documentação Swagger a partir das definições de rotas.

## Comandos

- `npm start` — roda a API com nodemon (lê configuração do `.env`, veja `.env.example` para as chaves necessárias).
- `npm test` — roda a suíte de testes Jest.
- `npx jest path/to/file.test.js` — roda um único arquivo de teste.
- `npx jest -t "nome do teste"` — roda testes que casem com um padrão de nome.
- `npm run doc` — regenera a documentação (`swagger.js`): `swagger_output.json` com todos os endpoints (servido em `/doc`) e `swagger_integracao.json` só com o que um token de integração pode chamar (servido em `/doc/integracao`). `npm run doc:conferir` confere se os dois estão em dia com as rotas (roda no pipeline). Leva cerca de 2 minutos.

Não há script de lint configurado.

### Variáveis de ambiente

Copie `.env.example` para `.env` e preencha com valores reais antes de rodar localmente (`SECRET`, `PORT`, credenciais de e-mail, etc.). O banco vem do CNPJ do login: a Xkey devolve prefixo e IP, e a API conecta nesse IP com `DB_USER`/`DB_PASSWORD`/`DB_PORT` (iguais para todos os servidores). Em desenvolvimento, `DB_LOCAL_HOST` troca o IP de toda empresa por um servidor de teste (ex.: 192.168.100.241, que tem os bancos de teste de todos os clientes) e, se o prefixo da Xkey não existir lá (ou a Xkey não responder), procura o CNPJ nas filiais de todos os bancos desse servidor (`services/geral/empresa_servidor_teste.js`); `DB_HOST`/`DB_PREFIX` só valem no banco único (`MULTI_EMPRESA=N`, legado, usado pelo demo e a ser removido). O `dotenv-safe` valida a presença dessas variáveis na inicialização — variáveis ausentes derrubam o boot.

## Arquitetura

### Fluxo das requisições

`app.js` inicializa o Express, aplica `cors`/`body-parser`, e delega toda a montagem de rotas para `endpoints.js`, que mapeia ~80 prefixos de URL para módulos de rotas em `routes/**` (agrupados por domínio de negócio: `auxiliares`, `geral`, `financeiro`, `parametro`, `compra`, `vendas`, `ppcp`, `enderecamento`, `integracao`, `upload`, `zxing`). O Swagger UI é servido em `/doc` (todos os endpoints) e `/doc/integracao` (integrações) a partir dos JSON gerados por `npm run doc` (ver "Documentação da API"). A página (cabeçalho, índice, busca e textos em português) e a collection do Postman para download (`/doc/integracao/collection.json`, montada na hora a partir do `swagger_integracao.json`, sem arquivo próprio para regenerar) ficam em `utils/documentacao/`.

Cada arquivo de rota liga os verbos HTTP a um controller correspondente em `controllers/<domínio>/<nome>.js`, normalmente protegido pelo middleware `verificarjwt` (`middlewares/verificarjwt.js`), exceto endpoints públicos (auth, algumas consultas de GET por id/foto).

Os controllers são enxutos: eles interpretam o `req`, chamam `services/<domínio>/<nome>.js` (lógica de negócio, composição entre models, filtros baseados em `Op`) ou diretamente os models Sequelize em `models/<domínio>/<nome>.js`, e então formatam a resposta JSON. Existe uma camada `repositories/` para alguns módulos mais recentes (ex.: `repositories/compra/fornecedor_repository.js`), mas ainda não é o padrão — a maior parte do código vai direto de controller para service/model.

### Configuração multi-banco do Sequelize

`databases/` define cinco bancos por empresa (cliente), um por schema MySQL, com o prefixo da empresa da requisição:
- `sq_principal.js` → `${prefixo}_principal`
- `sq_publico.js` → `${prefixo}_publico`
- `sq_financeiro.js` → `${prefixo}_financeiro`
- `sq_producao.js` → `${prefixo}_producao`
- `sq_xlog.js` → `${prefixo}_xlog`

(`databases/principal.js` é código morto — uma conexão `mysql2` crua e comentada.)

### Várias empresas na mesma API (padrão)

Uma só API atende todas as empresas, cada uma com os seus bancos. O banco único (`MULTI_EMPRESA=N`, `DB_HOST`/`DB_PREFIX` do `.env`) é legado: só o demo usa e será removido — não crie nada que dependa dele.

- **Empresa da requisição**: `middlewares/identificar_empresa.js` (antes de todas as rotas) usa a empresa do JWT ou, sem token, o CNPJ de `/cnpj/<cnpj>/rota` (o front monta a URL da API assim), do header `x-empresa` ou do corpo do `POST /auth`. O CNPJ é localizado na Xkey (`services/geral/empresa_cnpj.js`: prefixo do banco, IP e `token_api`; a API conecta no IP da Xkey com `DB_USER`/`DB_PASSWORD`, ou em `DB_LOCAL_HOST` quando configurado) e a empresa fica no contexto da requisição (`utils/contexto_requisicao.js`, AsyncLocalStorage). O login (`POST /auth/empresa` e `POST /auth`) grava a empresa no JWT.
- **Cliente com servidor próprio** (temporário, até migrar): quando a Xkey devolve `url_node`, `POST /auth/empresa` responde `api` (essa URL) e `token` (o `token_api`, exceção ao filtro de credenciais) sem acessar o banco, e o front passa a usar a API do cliente. A Xkey tem prioridade sobre `EMPRESAS_FIXAS` (que só vale para CNPJ sem cadastro nela ou com ela fora do ar); o login consulta a Xkey sem o cache e a conferência periódica do front manda `cache: true` (cache de 10 min). No servidor do cliente com várias empresas no mesmo banco, a API roda com várias empresas (sem `MULTI_EMPRESA=N`) e atende cada CNPJ no prefixo e no IP da Xkey (IP obrigatório); o `url_node` só é usado pelo `POST /auth/empresa` da API central. `URL_NODE_PROPRIA` (opcional, a URL dela no `url_node`) restringe o servidor às empresas desse `url_node` (as demais recebem 403).
- **Models**: `databases/fachada.js` — `database.define()` só registra a definição; cada uso do model vai para o model real da empresa da requisição (conexões em `databases/conexoes_empresa.js`). Os models continuam escritos como sempre. Sem empresa identificada, qualquer consulta é recusada (`ErroSemEmpresa`). O Bluebird do Sequelize 5 roda com `asyncHooks` para não perder o contexto nos `.then()`.
- **Regras para código novo** (`utils/banco_empresa.js`):
  - nunca `process.env.DB_PREFIX` no SQL: use `bancoEmpresa.prefixo()` ou, em constante, `const PUBLICO = bancoEmpresa.banco('publico')` (calculado a cada uso);
  - **nada no topo do arquivo que monte SQL com o banco da empresa ou consulte o banco (obrigatório — derruba a API inteira)**. Ao subir, a API carrega todos os arquivos de rota antes de existir login ou requisição, ou seja, sem empresa. Qualquer código fora de função que chame `bancoEmpresa.prefixo()`, `PUB()`/`PRI()`/`FIN()`, `filtros.SQL.X()` ou um model lança `ErroSemEmpresa` ("Empresa não identificada. Faça login novamente."), o `app.listen` não é chamado e a API não sobe para nenhuma empresa, nem o acesso restrito (17/11/2026, `controllers/compra/transferencia_setores.js`):
    - vale para constantes, objetos de configuração (ordenações, colunas, mapas) e template strings: ``recebedor: ['RECEBEDOR_ID', `${filtros.SQL.RECEBEDOR()} {d}`]`` no topo do arquivo derruba a API; ``recebedor: ['RECEBEDOR_ID', () => `${filtros.SQL.RECEBEDOR()} {d}`]``, chamado na hora de usar, não;
    - use função (`const USOS = () => [...]`, `const EXTRAS = () => [[Sequelize.literal(...), 'x']]`) ou `get sql()`; rotina que cria/ajusta tabela no início usa `require('../../databases/fachada').aoAbrirEmpresa(rotina)` (roda uma vez por empresa);
    - o teste `test/geral/carregar_rotas.test.js` (no `npm test` e no pipeline) monta todas as rotas sem empresa e falha nesse caso; confira também subindo a API (`npm start` deve mostrar "Api rodando em ...") antes de enviar;
  - configuração que varia por cliente (`PASTA_SAX`, `API_HOST`/`API_PORT`/`API_TOKEN` do serviço do desktop, `MAIL_*`, `COD_HASHED`, `CAMINHO_FOTOS*`, `API_URL_PUBLICA`) vem de `bancoEmpresa.config('NOME')` (`EMPRESA_<PREFIXO>_NOME` no `.env`, senão `NOME`), lida dentro da função, nunca no topo do arquivo;
  - cache em memória com dados do banco é separado por empresa: `const cache = bancoEmpresa.porEmpresa(() => ({}))` e `cache()` no uso;
  - rotina fora de requisição (cron) roda por `bancoEmpresa.paraCadaEmpresa(rotina)` (uma vez por CNPJ de `ROTINAS_EMPRESAS`, cada uma no banco dela; ver `services/financeiro/open_finance_cron.js`).

Cada model usa a conexão `sq_*` correspondente ao seu schema e se define com `timestamps: false, freezeTableName: true` — os nomes de tabelas/colunas são identificadores legados em português e maiúsculas, mapeados via `field: 'CODIGO'` etc., enquanto os nomes de atributos usados no JS são minúsculos (ex.: `codigo`, `descricao`). Ao criar um novo model, siga esse padrão e escolha o banco `sq_*` correto conforme o schema real da tabela.

As associações entre models (hasMany/belongsToMany) são centralizadas em `models/index.js` — nem todo model está lá, apenas os que têm associações explícitas entre si.

### Autenticação

Baseada em JWT. `POST /auth` (`controllers/auth.js`) valida credenciais contra `models/vendas/colaborador` (hash de senha SHA-256) ou, no `modo: 'admin'`, delega para um endpoint de login legado externo. Em caso de sucesso, assina o registro completo do usuário em um JWT usando `SECRET`.

Rotas protegidas usam `middlewares/verificarjwt.js`, que também exige um header `token-api-sax` validado contra `services/geral/api_sax` (com várias empresas, o padrão, o navegador não envia o token: vale o `token_api` da empresa devolvido pela Xkey, guardado só na API, com as mesmas restrições; JWT sem empresa responde 401 `sessao_expirada`). O middleware resolve `req.supervisor` e `req.restrito` (acesso restrito também vale como supervisor); a permissão de cada função é conferida no controller com `helper.verificarPermissao()`, que responde 403 com o caminho da permissão.

**Login pela conta Xkey** (primeiro passo do login do SAX Web e do aplicativo): `POST /auth/xkey` confere o e-mail e a senha no saxwebv2 (`saxweb_app/login`) e entra com o colaborador vinculado ao usuário da Xkey (`cad_vend.XKEY_USUARIO_ID`, índice único; vínculo no cadastro novo do colaborador, obrigatório com "Acesso ao sistema", com a permissão 003.02, ou em Colaboradores > Mais ações > Usuário Xkey, só supervisor ou acesso restrito; regras em `services/vendas/colaborador_xkey.js`; `services/geral/login_xkey.js`). Com várias empresas, a escolha vai pelo `POST /auth/xkey/empresa` (chave de 10 minutos). Empresa com `url_node` (servidor próprio): a API central chama o `POST /auth/xkey` da API do cliente (`remoto: true`, só os CNPJs dela), que confere o vínculo no banco dela e faz o login lá; a resposta leva `api` e `token_api` para o front e o app passarem a usá-la. Sem vínculo, vale o login por usuário e senha.

`models/vendas/colaborador.js` mapeia a tabela `cad_vend` (banco `sq_publico`) — esse é o cadastro de usuários do sistema. Neste projeto, "usuário" e "vendedor" são o mesmo conceito: se um prompt/tarefa mencionar "usuário", entenda como um registro de `cad_vend`, o mesmo cadastro referenciado como `colaborador`/`vendedor` no código (campo `VENDEDOR` em tabelas como `permissoes`, `ct_receb`, `pedido`, etc.).

**Regra de acesso do supervisor**: em qualquer endpoint que implemente restrição de acesso a dados por usuário (row-level scoping — ex.: um vendedor só vê os próprios registros), um colaborador com `SUPERVISOR = 'S'` (exposto como `req.supervisor` após `verificarjwt`) nunca deve sofrer essa restrição — supervisor sempre enxerga todos os registros, independente de outras permissões ou filtros aplicados aos demais usuários. Ao implementar ou revisar autorização em um novo endpoint, sempre dispense as checagens de escopo para o supervisor — use `helper.ehSupervisor()` (cobre também o acesso restrito) em vez de comparar o campo direto.

### Hashing de chave primária

`utils/helper.util.js` expõe `verificarCodificarPk`/`verificarDecodificarPk`, que opcionalmente ofuscam PKs inteiras usando `hashids`, controlado pela variável `COD_HASHED`. O getter `codigo` de muitos models já chama `verificarCodificarPk` automaticamente; os controllers precisam chamar `verificarDecodificarPk` nos IDs vindos da URL/body antes de consultar. Com `COD_HASHED=0` (padrão atual) essas funções não fazem nada, mas continue usando-as em qualquer endpoint novo para que o hashing possa ser ativado sem alterar os controllers.

### Convenções de query em listagens

`helper.util.js#criaCondicaoLista` centraliza o contrato comum de querystring dos endpoints de listagem: `offset`/`limit` (padrão 100, `limit=-1` significa sem limite), `ordem` (ordenação em JSON `{campo, ordem}`), filtros de intervalo `data_inicial`/`data_final`, e filtro `ativo`. `buscaTexto` monta condições `OR`/`LIKE` em uma lista de campos, com suporte a um trecho entre aspas para busca por frase exata. Reutilize esses helpers em novos endpoints de listagem em vez de reimplementar paginação/ordenação/busca.

### Leitura de código de barras

`routes/zxing/lerCodigoBarras.js` executa um processo Java (`java -cp ".;libs/*" DecodeBarcode <imagem>`) usando os jars do ZXing em `libs/` e o `DecodeBarcode.java`/`.class` na raiz do repositório, em vez de uma lib JS pura. Requer um JRE no host e que o diretório de trabalho seja a raiz do repositório ao disparar o processo.

### Open Finance (TecnoSpeed): só a rotina automática chama (obrigatório)

Só as rotinas de `services/financeiro/open_finance_cron.js` chamam a TecnoSpeed: o extrato às 04:00, 10:00 e 14:00 (`HORARIOS_AUTOMATICOS` em `open_finance_limites.js`), o protocolo a cada 30 min (reaproveitado por 6 h) e, ao subir a API, só as contas que perderam o último horário. O botão "Sincronizar" da Conciliação, o "Saldo do Open Finance" e as telas só leem o que a automática gravou (`atualizarPelaAutomatica`, `lerSaldo` sem `provedor`); recusa do provedor põe a conta em pausa (`registrarFalha`). Em 23/11/2026 a segurança da TecnoSpeed bloqueou a conta pelo excesso de requisições. Toda chamada passa por `cabecalhos()` (com o `User-Agent` `SaxWeb/1.0`, exigido por eles). Exceções: o vínculo da conta (Contas movimento > Open Finance), que antes confere a vaga na quantidade contratada na Xkey (`open_finance_licenca.js`, 409 sem vaga), e a limpeza dos cadastros repetidos, só do acesso restrito (`open_finance_repetidos.js`).

### E-mail e mensageria

`templates/emailsTemplate.js` contém templates HTML de e-mail enviados via `nodemailer` (config: variáveis `MAIL_*`). O WhatsApp é enviado só pelo XKEYchat da empresa (fila `services/integracao/xkeychat_fila.js`; configuração em Parâmetros > Integrações > XKEYchat; chamadas reais só com `XKEYCHAT_LIBERADO=S` e rotinas só com `XKEYCHAT_AGENDADO=S` — ver `docs/xkeychat/README.md`).

## Idioma

Responda sempre em português do Brasil: atualizações durante o trabalho, perguntas, resumos e tabelas finais, sem trechos em inglês.

## ACBr: não alterar sem confirmação (obrigatório)

O conteúdo da pasta `C:\ACBr` **nunca** deve ser alterado (criar, editar, mover ou excluir arquivos) sem antes perguntar ao usuário se deve alterar. Qualquer alteração só é feita **depois da confirmação explícita** do usuário, mostrando antes o que será mudado e em quais arquivos. Leitura e consulta são livres.

## Revisão do banco de dados (obrigatória ao criar ou refazer telas)

Toda tela nova ou refeita inclui a revisão das tabelas que ela usa, apresentada ao usuário **antes** de qualquer alteração no banco ou na API:

- Levante a tabela principal e as tabelas de vínculo (model da API → tabela e banco `${DB_PREFIX}_principal`, `_publico` ou `_financeiro`) com `SHOW CREATE TABLE`.
- Verifique chave primária, chaves estrangeiras e a regra `ON DELETE`, índices nas colunas de busca e de vínculo e unicidade que evite registros repetidos.
- Meça, campo a campo, os vínculos preenchidos, zerados (`0`), nulos e órfãos (código que não existe na tabela de origem).
- Confira se o que o front envia é o que a API grava (nome dos campos e das listas vinculadas).

Cuidados:

- O SAX desktop usa o mesmo banco e grava `0` para "sem vínculo": não crie chave estrangeira nesses campos. Valide os códigos na API ao gravar (resposta 422 com a lista dos problemas).
- Mudanças de estrutura vão num script SQL na pasta `scripts_banco/` deste repositório (registrado no `scripts_banco/README.md`: o que faz, ordem de aplicação, impacto no desktop e onde já foi aplicado), parametrizado com `${DB_PREFIX}` e com `USE` em cada seção (o MySQL 5.6 exige banco selecionado em `DELETE` com apelido). Exemplo: `scripts_banco/script_vinculos_fornecedor.sql`.
- Script que cria permissão (`permissoes_item` / `permissoes_funcoes`) não basta: a permissão também precisa entrar na árvore do desktop (`../newsax/Resources/Permissoes/PERMISSOES.xml` e o `<MÓDULO>-TREEVIEW.TRV`), senão some do catálogo quando o desktop regerar as tabelas de permissão a partir desses arquivos. Regras (posição de cada função, TRV do módulo, códigos de 4 dígitos na faixa 1000+) estão na seção de Permissões do CLAUDE.md do saxweb3.0.
- Faça backup das tabelas antes de aplicar no banco local e avise o impacto no desktop.
- **Enumerados com valor legível (obrigatório)**: coluna `enum` nova ou refeita usa valores que se explicam sozinhos, em maiúsculas com `_`, e não uma letra por opção. Exemplo: `OPCAO_SIMPLES_IBSCBS enum('SIMPLES_DENTRO_DAS','SIMPLES_FORA_DAS','SIMPLES_MEI')`, e não `enum('T','H','M')`. A exceção é sim/não, que segue `enum('N','S')`. No desktop, o `TStringField` da coluna precisa do `Size` do maior valor. Não renomeie valores de enum antigos que o desktop já grava sem combinar antes.
- **Versão do desktop com procedure, função, gatilho ou evento (`BEGIN ... END`) (obrigatório)**: o arquivo de `scripts_banco/versao_sax/` leva `/***TRIGGER***/` depois de **cada** comando (`DROP`, `CREATE ... END`, `CALL`), sem `;` no fim do bloco (modelo: `scripts_banco/versao_sax/script_corrige_fk_cad_vend_renomeada.sql`). Sem o marcador, o desktop e a atualização do SAX Web dividem o script por `;` e cortam o bloco. A versão é gravada no cadastro central **exatamente como o arquivo testado**, pelo `gravar_versao_script_sax.sh` do `saxweb-ia` (nunca editada, dividida ou com separador trocado à mão). Em 25/11/2026 a 4.3.5.0 foi gravada à mão com `;` e parou a atualização dos bancos em "DECLARE v_principal..."; desde então a atualização do SAX Web (`services/geral/atualizar_banco.js`) recusa a versão nesse formato sem executar nada. Regras completas: skill `script-banco` e `decisoes/plataforma/versao_script_sax.md` do `saxweb-ia`.

## Estoque: gravação só pela rotina única (obrigatório)

É **expressamente proibido** criar outro método, consulta ou rota que altere os saldos de estoque nas tabelas `${DB_PREFIX}_principal.prod_setor` (coluna `ESTOQUE` e os lotes/séries do setor) e `${DB_PREFIX}_principal.mvto_produtos`. **Toda alteração de estoque — nota de entrada e saída, exclusão/estorno de nota, produção (PPCP), lote de montagem, transferência, acerto, balanço — passa obrigatoriamente pela rotina única de estoque** (`services/estoque/movimento.js`), que grava o movimento e o saldo do setor juntos, na mesma transação, com trava, regra de fator da unidade do desktop, setor obrigatório, controle de saldo negativo pelo parâmetro da empresa, log próprio e aviso às integrações. Nunca faça `UPDATE ... ESTOQUE`, `INSERT`/`DELETE` em `mvto_produtos` ou `.update({ estoque })` fora dela; se uma operação nova precisar de algo que a rotina não faz, amplie a rotina. Rotas genéricas de cadastro (`/prod_setor`) não alteram saldo.

## Custos e preços: gravação só pelo serviço único (obrigatório)

É **expressamente proibido** criar outro método, consulta ou rota que altere custos ou preços:
`${DB_PREFIX}_publico.cad_prod` (colunas `CUSTO_MEDIO`, `ULT_CUSTO`, `ULT_RECALC`, `BLOQ_RECALC`), `prod_tabprecos`, `descmax_prod`,
`grade_tabprecos`, `descmax_grade`, `margem_prod`, `margem_grade`, `${DB_PREFIX}_principal.historico_custo_produto` e
`${DB_PREFIX}_xlog.log_prod`. **Toda alteração passa por `services/precos/`** (interface no `services/precos/README.md`), que aplica sempre o
mesmo cálculo (fórmulas do desktop com as correções documentadas), os mesmos arredondamentos, o log de preços (`log_prod` com a origem
certa), o histórico do custo e o ponto de extensão das integrações (`extensoes.aoGravarPreco`). Cada função recebe a transação de quem
chama. Se uma tela nova precisar de algo que o serviço não faz, amplie o serviço. Criar produto (`INSERT INTO cad_prod`) continua no
cadastro, com o custo inicial de `precos.custoMedio.CUSTO_PRODUTO_NOVO`; as rotas genéricas de produto removem os campos de custo
(`precos.custoMedio.semCamposDeCusto`). O gerador do ambiente demo (`demo/`) grava dados fictícios direto no banco e fica fora da regra.

| Função do serviço | Quem usa |
|---|---|
| `tabelas.contexto` / `recalcular` / `gravar`, `atualizarCustoEPrecos` | Desbloqueio de produtos (`controllers/compra/desbloqueio_produtos.js`), Reajuste de preços |
| `reajuste.*` (`estadoInicial`, `aplicarAjustes`, `planejar`, `gravar`, `custoEngenharia`), `gravarDescontoMaximo`, `trocarMargensProduto` | Reajuste de preços (`controllers/compra/reajuste_precos.js` e `reajuste_precos_planilha.js`) |
| `custoMedio.novoCustoPelaUltimaCompra`, `atualizarCompostos` | Desbloqueio de produtos |
| `custoMedio.gravarCusto` | Desbloqueio, encerramento de OP (`ppcp/ordens_producao_encerramento.js`), estorno do encerramento (`ppcp/ordens_producao_acoes.js`) |
| `custoMedio.excluirHistorico` | Estorno do encerramento de OP |
| `custoMedio.CUSTO_PRODUTO_NOVO`, `semCamposDeCusto` | Duplicar produto (`compra/produto_acoes.js`), `PUT /produto` antigo (`services/compras/produto.js`) |
| `bloqueio.conferir` / `transacaoConfere` / `marcarPelaNota` | Notas (`services/financeiro/faturamento_entrada.js`: confere e marca), vendas web (`vendas/pedido_venda_gravacao.js`, `pedido_venda_acoes.js` duplicar), `/pedido` (`vendas/pedido.js`) |
| `gravarPrecoManual`, `desvincularUnidade`, `excluirPrecosProduto` | Cadastro de produtos (`compra/produto_cadastro.js`), grades (`geral/grade_cadastro.js`) |
| `duplicarPrecosProduto` | Duplicar produto |
| `criarLinhasTabela`, `duplicarTabela`, `excluirVinculosTabela` | Tabelas de preços (`compra/tabela_preco_cadastro.js`) |
| `gravarPrecoGrade`, `excluirPrecosGrade` | Grades (`geral/grade_cadastro.js`) |
| `gravarLinhasTabela` | Tabela de preço antiga (`services/financeiro/tabela_preco.js`) |

**Trava contra regressão:** `node scripts/verificar_precos.js` (e o teste `test/precos/trava.test.js`, no `npm test`) procura INSERT,
UPDATE, DELETE e gravações por model nessas tabelas/colunas fora de `services/precos/` e falha se encontrar; uma leitura legítima que
cite o nome da tabela (ex.: lista de usos antes de excluir) leva o comentário `precos-somente-leitura` na linha. Testes do cálculo:
`npx jest test/precos`; conferência em massa contra uma base (só leitura): `node scripts/conferir_precos.js <prefixo>`.

## Baixa de títulos e caixa: gravação só pelo serviço único (obrigatório)

É **expressamente proibido** criar outro método, consulta ou rota que grave a baixa de um título ou o movimento do caixa:
`${DB_PREFIX}_financeiro.ct_receb` / `ct_pagar` (colunas `VALOR_PAGO`, `DATA_PGTO`, `COD_CAIXA`), `contas_mvtos`, `caixas_mvtos`,
`mv_caixa` e `mov_caixa`, nem as espécies da baixa (`cheques`, `contas_cheques`, `cartao_mvtos`, `contas_cartoes`,
`cred_clie`, `cred_forn`, `contas_cred`, `caixas_cred`). **Toda baixa e todo estorno de baixa passam por `services/financeiro/baixa/`**, e toda gravação do
caixa/balcão (abrir, fechar, reabrir, lançamentos, transferências, encerramento, exclusão) por `services/financeiro/caixa_balcao.js`.
O serviço de baixa lança no **caixa aberto do usuário** quando existe (sessão `mov_caixa` com `STATUS = 'A'` e `COD_VEND` = usuário:
`mv_caixa` + `caixas_mvtos` + `COD_CAIXA` no título, saldos da sessão regravados) e, sem caixa aberto, na conta informada (`mv_conta`
com o saldo da conta + `contas_mvtos`), sempre com o `COD_BAIXA` reservado pela trava nomeada. Os saldos do caixa são **sempre
calculados na hora** (regras do desktop em `caixa_balcao.saldosDosComponentes`/`sqlCreditos`); os `SALDO_*` de `mov_caixa` são
regravados para o desktop ao fechar, ao encerrar e sempre que um lançamento da sessão muda. Cada função recebe a transação de quem
chama. Se uma tela nova precisar de algo que o serviço não faz (ex.: baixa parcial, cheque, cartão, crédito), amplie o serviço.
As rotas genéricas de cadastro (`PUT/POST /contas_receber` e `/contas_pagar`) ignoram `valor_pago`, `data_pagamento` e `cod_caixa`.
O gerador do ambiente demo (`demo/`) grava dados fictícios direto no banco e fica fora da regra.

| Função | Quem usa |
|---|---|
| `baixa.receber.baixar(pedido, { usuario, permissoes })` / `baixa.receber.estornar({ codigo }, { simular })` / `preparar` | Recebimentos com todas as espécies (dinheiro, Pix, cheque, cartão, crédito do cliente, troco, parcial, a mais, antecipar) e estorno da baixa inteira: `POST /baixa_titulos` (tipo R), `/baixa_titulos/estorno` e `GET /baixa_titulos/preparar` (`receber.js` + `credito.js`, `cheque.js`, `cartao.js`, `juros.js`) |
| `baixa.baixar(pedido, { usuario, podeAlterarData })` / `baixa.estornar({ tipo, codigo })` | Pagamentos: `POST /baixa_titulos`, `/baixa_titulos/estorno` (com `simular`) e `GET /baixa_titulos/preparar?tipo=P` (tipo P, `controllers/financeiro/baixa_titulos.js`): data e saldo do caixa, juros/multa do tipo de pagamento com lançamentos à parte, conciliar, histórico, recibo (RECIBO_BAIXA, 115.12), a baixa proporcional dos títulos originais do agrupamento, baixa parcial (restante em título novo, rateio refeito), valor a mais como crédito do fornecedor, troco e "Antecipar" (com o estorno desfazendo o crédito), e em `formas` o crédito do fornecedor usado (outro fornecedor com CREDITO_OUTRO_CLIENTE_FORNECEDO), cheques emitidos (folha em branco) e cheques recebidos repassados (`pagar_formas.js`; listas em `GET /baixa_titulos/pagar/cheques` e `/pagar/credito`), com o estorno devolvendo folhas, cheques e crédito; título não aprovado sem 115.15 liberado por supervisor com usuário e senha (`liberacao` no POST, log '5'); lote contábil da baixa com a integração ativa (`pagar_contabil.js`, `GET/POST /baixa_titulos/pagar/contabil`, estorno exclui o lote aberto e recusa o encerrado), como `BAIXAR_PAGAR.pas` |
| `baixa.gerarPagamentoBaixado` / `excluirPagamentoGerado`, `baixa.conta.lancar` / `excluir`, `baixa.banco.comTravaCodBaixa` | Conciliadora de cartões (`services/financeiro/conciliadora/baixa.js`) |
| `baixa.baixarPeloExtrato` (lançamento conciliado + títulos, juros/multa, desconto ou parcial via `titulo.dividirParcial`), `baixa.conta.conciliar` / `desconciliar` (saldo conciliado, cheque emitido, linha do extrato), `baixa.comissao.liberarNaConciliacao` / `bloquearNaDesconciliacao`, `titulo.inserirReceber` / `inserirPagar`, `gerarPagamentoBaixado` / `excluirPagamentoGerado` (tarifa da regra de texto), `estornar` | Conciliação bancária (`services/financeiro/conciliacao/`, rota `/conciliacao_bancaria`) |
| `baixa.credito.lancarManual` / `alterarManual` / `excluirManual` / `recalcular` e `baixa.creditoFornecedor.*` (as mesmas, em `credito_fornecedor.js`) | Créditos de clientes e de fornecedores (`controllers/financeiro/credito_cliente.js` e `credito_fornecedor.js`, rotas `/credito_cliente` e `/credito_fornecedor`): lançamentos manuais com o saldo do cadastro (`cad_clie` / `cad_forn`.`CREDITO`) acertado junto e o recálculo do saldo |
| `baixa.credito.lancar`, `ler` e `excluirDaNota` (só lançamentos da própria nota; recusa com 409 o crédito já usado numa baixa; o saldo do cliente volta junto) | Gerador de comissões (`services/vendas/comissao_motor/index.js`): o recálculo exclui os créditos e débitos ao cliente gerados pela regra de comissão da nota e lança os novos |
| `baixa.comissao.comissoesDosTitulos` / `analisarTrocaVendedor` / `transferirVendedor` (a comissão gerada no faturamento em `comis_pgto` passa para o vendedor novo do título, se ainda não paga e sem conflito com outro vendedor da nota) | Contas a receber > Alteração dinâmica (`controllers/financeiro/contas_receber_alteracao.js`, rotas `/contas_receber/alteracao_dinamica`) |
| `contas_pagar.montarFiltros` (condições da listagem de contas a pagar: situação, período, empresas liberadas, fornecedores do colaborador, aprovação/115.23 e alçada, transferências, texto e filtro avançado) | Pagamentos > Alteração dinâmica (`controllers/financeiro/contas_pagar_alteracao.js`, rotas `/contas_pagar/alteracao_dinamica`; 152.01, 143.03/.04/.05, remessa e alçada reaberta; `docs/contas_pagar_alteracao_dinamica/`) |
| `caixa_balcao.*` (saldos, abrir, fechar, reabrir, transferências, encerrar, estornarEncerramento, excluir) | Resumo e Movimento de caixa/balcão (`controllers/financeiro/caixa_balcao.js`, rota `/caixa_balcao`) |
| `baixa.conta.lancar` / `excluir`, `baixa.gerarPagamentoBaixado` (`conciliar: false`) / `excluirPagamentoGerado` | Descontos de duplicatas (`services/financeiro/desconto_duplicata/efetivacao.js`, rota `/desconto_duplicata`): efetuar e estornar o desconto, cancelar o desconto de um título e estornar o cancelamento; a baixa de recebimentos recusa título descontado |
| `baixa.conta.lancar` / `excluir`, `baixa.gerarPagamentoBaixado` / `excluirPagamentoGerado`, `baixa.banco.comTravaCodBaixa` e `baixa/cartao_antecipacao.js` (`reservar` / `liberar` os recebíveis em `cartao_mvtos.COD_ANTECIPACAO`, `marcarBaixados`, `liberarComissao` / `bloquearComissao` pelo cartão) | Antecipação de cartões recebidos (`services/financeiro/antecipacao_cartao/`, rota `/antecipacao_cartao`): incluir/alterar/excluir reservando os recebíveis, efetuar (crédito do bruto conciliado + pagamentos das tarifas/juros já baixados) e estornar |
| `baixa.link.baixarTitulo` / `baixa.link.gerarTituloDoOrcamento` (`baixa/link_pagamento.js`: o título pago pelo link assume o tipo de recebimento do link — o da cobrança no PIX Sicredi, o marcado `INCREAZY = 'S'` da filial no XKEY Pagamentos; depois, conta do tipo de recebimento ou recebíveis do cartão, crédito antecipado do orçamento) | Links de pagamento pagos — título avulso, baixa direta, parcela do link no agrupamento e título do orçamento (`services/financeiro/link_pagamento/efetivacao.js`, rota `/link_pagamento`); o agrupamento pelo link usa `agrupamento.agruparCopiandoOrigem` |

**Trava contra regressão:** `node scripts/verificar_baixas.js` (e o teste `test/financeiro/baixa_trava.test.js`, no `npm test`)
procura UPDATE de `VALOR_PAGO`/`DATA_PGTO`/`COD_CAIXA` em títulos, INSERT de título já baixado, gravações em `contas_mvtos`,
`caixas_mvtos`, `mv_caixa` e `mov_caixa`, gravações nas tabelas das espécies (acima; exceção: a conciliadora marca `cartao_mvtos`
como baixado) e gravações por model com esses campos fora dos dois serviços, e falha se encontrar (as rotas `POST/PUT/DELETE`
de `/cheque_receber` e `/cartao_receber` respondem 405); uma
leitura legítima (ou um título que nasce em aberto com `VALOR_PAGO` 0) leva o comentário `baixas-somente-leitura` na linha ou em
uma das duas linhas acima. Testes: `npx jest test/financeiro`; conferência dos saldos contra uma base (só leitura): compare
`caixa_balcao.saldos` com os `SALDO_*` gravados pelo desktop nas sessões fechadas.

## Aprovação de contas a pagar por alçadas (obrigatório)

Nas empresas com `empresa_parametros.alcada_ativa = 'S'`, todo título a pagar novo em aberto entra no motor de alçadas
(`services/financeiro/alcada/`, documentação em `docs/aprovacao_alcadas_pagar.md`) por gatilho de `ct_pagar`, e o banco recusa
a baixa e a liberação (`LIBERADO_PAGAMENTO = 'S'`) do título até a cadeia terminar (situação AP em `aprovacao_titulo`).

- Código novo que **baixa** título a pagar passa pelo serviço de baixa, que já confere a alçada (`conferirAlcada`); outra
  porta de baixa precisa chamar `alcada.bloqueioDoTitulo` antes e dar a mensagem dele (409).
- Código novo que **libera** pagamento (`LIBERADO_PAGAMENTO = 'S'`) não pode fazê-lo em título na alçada: confira com
  `alcada.lerAprovacao` e responda 409 (ver `PUT /contas_pagar/:id/aprovacao` e `whatsapp_aprovacao.js`).
- Só o motor (e a baixa parcial) grava com `@alcada_motor = 1` (`alcada.comMotor`). Supervisor e a permissão 115.15 não
  passam por cima da alçada.

## Pagamentos por remessa (CNAB 240 a pagar) (obrigatório)

O título a pagar autorizado cujo tipo de pagamento está ligado a um convênio (`pagamento_convenio`) vai ao banco numa
remessa CNAB 240 (`services/financeiro/remessa_pagamento/`, documentação em `docs/pagamento_remessa.md`; layout em
`docs/manuais/bancos/sicredi/`). Enquanto está enviado ou agendado (`pagamento_titulo.SITUACAO` RE/AG), o banco de dados
recusa a baixa e a exclusão do título (gatilhos de `ct_pagar` em `scripts_banco/script_ct_pagar_gatilhos.sql`); a baixa vem
do retorno do banco por `baixa.baixarPeloRetornoBancario` (conexão com `@pagamento_retorno = 1`).

- **Canal API (Sicoob)**: a remessa vai direto ao banco (`envio_api.js`; "Canal API" em `docs/pagamento_remessa.md`). Envio
  sem resposta fica "Conferir no banco" e **nunca** é reenviado sozinho: não solte `CHAVE_ENVIO` sem a certeza de que o
  banco não recebeu. PIX e transferência entre contas só saem no dia do pagamento (não têm cancelamento).
- Gatilho novo em `ct_pagar` vai no `script_ct_pagar_gatilhos.sql` (o MySQL 5.6 aceita um por momento/evento; ali ficam a
  alçada e a remessa juntas). Não recrie os gatilhos de `ct_pagar` em outro script.
- Código novo que baixa ou exclui título a pagar trata o erro do gatilho (SQLSTATE 45000) como 409 com a mensagem dele.
- Nenhum outro código grava `@pagamento_retorno = 1`.

## Log de auditoria (obrigatório em toda tela nova ou refeita)

Toda inclusão, alteração e exclusão feita pelo usuário nos cadastros deve ser registrada com `utils/auditoria.js`:

```js
const auditoria = require('../../utils/auditoria');
const antes = await Service.details({ codigo });          // leia o registro ANTES de gravar
await Service.update(dados);
const depois = await Service.details({ codigo });
await auditoria.registrar(req, { tabela: 'cad_forn', entidade: 'Fornecedor', registroId: codigo, acao: 'A', antes, depois, rotulos, descricao });
```

- Grava em `${DB_PREFIX}_xlog.log_alteracao` (usuário de `cad_vend`, apelido, data/hora local, IP, tabela, registro, ação `I`/`A`/`E`, resumo e a lista campo a campo `{campo, rotulo, de, para}` em JSON) e um resumo na tabela `log` do desktop. A tabela é criada por `scripts_banco/script_log_alteracao.sql`.
- `rotulos` usa os mesmos nomes de campo da tela; alteração sem diferença não gera log; falha ao gravar o log nunca interrompe a operação (só vai para o console).
- Exclusão: leia os registros antes de excluir e registre um log `E` para cada um, só depois que a exclusão der certo.
- O histórico de um registro é consultado por `GET /log_alteracao?tabela=&registro_id=` e mostrado na tela do registro. Sem `registro_id`, o mesmo endpoint lista todas as alterações com filtros (período, usuário, tabela, ação e texto) para a tela Parâmetros > Log de usuário, e exige a permissão 065.01 (Monitoramento de usuários).
- Referências: `controllers/compra/fornecedor.js` e `controllers/vendas/status.js`.

## Novidades: aviso de tela e funcionalidade nova (obrigatório)

Toda entrega com **tela nova, funcionalidade nova ou recurso novo** cria, no mesmo commit, uma novidade que aparece em modal para o usuário quando ele entra no módulo (todas as empresas). **Correção, ajuste de layout ou mudança interna não entra**, só o que é novo para o usuário.

- Crie a pasta `novidades/<AAAA-MM-DD>-<assunto>/` (data da entrega, assunto em minúsculas com hífens) com `novidade.json` e os prints. Formato completo em `novidades/README.md`.
- `novidade.json`: `titulo`; `descricao` (o que é, para que serve e onde fica no menu, em texto simples); `modulo`; `data_inicio` e `data_fim` (obrigatórias, `AAAA-MM-DD`); `link_wiki` (o post da wiki da tela, se houver, senão `""`); `imagens`.
- `modulo` é o módulo do menu do SAX Web em que o modal aparece: 1 Venda e Faturamento, 2 Compra e Estoque, 3 Financeiro, 6 CRM, 7 Gerenciamento de Projetos, 8 Imobiliária, 9 PPCP, 11 Parâmetros e Configurações, 14 BI, 0 todos.
- Período: aparece de `data_inicio` até `data_fim`, inclusive, e no dia seguinte ao fim já não aparece. Padrão: o dia da entrega até 30 dias depois.
- **No mínimo 1 e no máximo 3 prints** da tela real (PNG, JPG, WebP ou GIF, até 2 MB cada), tirados no ambiente demo, sem dados de cliente. Sem print não há novidade: se não der para tirar, avise o usuário antes de entregar.
- A API copia as pastas para a tabela `novidade` (banco público, `services/geral/novidade.js`) ao abrir cada empresa. O modal mostra só o que o usuário ainda não viu (`novidade_visualizacao`). Alterar uma pasta não volta a mostrá-la a quem já viu.
- O teste `test/geral/novidade_catalogo.test.js` (no `npm test`) reprova pasta fora do padrão.
- As empresas também cadastram novidades à mão em Parâmetros e Configurações > Novidades (supervisor ou acesso restrito, rota `/novidade`). Ali as novidades da Xkey (origem `X`) são só para consulta.

## Post e vídeo na wiki (obrigatório em toda tela nova)

Toda tela nova sai com o post de ajuda na wiki (skill `post-wiki` do `saxweb-ia`) **e** com o vídeo de tutorial (skill `video-wiki`), que já traz o projeto do vídeo e o áudio de fundo padrão.

- O vídeo é publicado no YouTube, na conta projetosxkey@gmail.com (canal Projetos XKEY), e incorporado no **topo** do post; o passo a passo escrito continua embaixo.
- **Nunca** envie o MP4 para a mídia da wiki: consome o espaço do servidor.
- Alteração que muda o que o vídeo mostra pede vídeo novo na mesma entrega, além da revisão do post.

## Documentação da API: atualizada a cada alteração (obrigatório)

Toda alteração na API que cria, remove ou muda um endpoint (caminho, método, parâmetros, corpo, respostas, permissão ou o que ele faz) atualiza a documentação **na mesma entrega**:

- Descreva a rota no próprio handler com os comentários do swagger-autogen: `#swagger.tags` (módulo e tela, ex.: `'Financeiro - Cenários'`), `#swagger.description` (o que faz, corpo esperado, respostas 403/409/422 e a permissão exigida) e `#swagger.parameters` dos filtros. Dentro dessas descrições, aspas duplas viram `&quot;` (aspas duplas dentro do texto quebram o gerador e o parâmetro some da documentação). Rota sem tag recebe a do módulo.
- Rode `npm run doc` e inclua `swagger_output.json` e `swagger_integracao.json` no commit. O pipeline roda `npm run doc:conferir` e **reprova** o pull request com a documentação desatualizada (endpoint faltando, endpoint que não existe mais ou descrição/parâmetro diferente).
- Rota liberada para os tokens de integração entra em `utils/token_api_rotas.js` (com a permissão por método); a versão de integração da documentação é montada a partir dessa lista, com a permissão na descrição de cada endpoint.
- Mudou o que uma integração vê (login, rota liberada, permissão, resposta de erro)? Revise também o post da wiki "SAX Web: API para integrações" (`/wiki/saxweb-api-para-integracoes/`) e o de "Parâmetros da API" (`/wiki/saxweb-parametros-da-api/`).
- Conflito nos JSON da documentação ao atualizar o ramo com a master: não resolva à mão; aceite qualquer um dos lados e rode `npm run doc` de novo.

## `.gitignore`: só o Thiago ou projetos@xkeysti.com.br alteram (obrigatório)

As regras do `.gitignore` deste repositório **só podem ser criadas, alteradas ou removidas pelo Thiago (thiago@xkeysti.com.br) ou pela conta projetos@xkeysti.com.br**. Em 13/11/2026 um commit acrescentou `test/` e restos de merge (`_BACKUP_`/`_BASE_`/`_LOCAL_`/`_REMOTE_*.gitignore`) ao `.gitignore`: por mais de um mês, todo teste novo ficou fora do git sem aviso e não rodou no pipeline (corrigido em 18/12/2026, commit `5118e9b8`).

- Antes de mexer no `.gitignore`, confira quem está trabalhando (`git config user.email`). Se não for um desses dois e-mails, **não altere**: diga ao desenvolvedor que a mudança precisa ser pedida ao Thiago ou a projetos@xkeysti.com.br e siga sem ela.
- Isso vale também para resolver conflito de merge no `.gitignore`: fique com o lado da master e não acrescente linhas.
- A pasta `test/` **nunca** é ignorada; arquivo de conflito de merge (`*_BACKUP_*`, `*_BASE_*`, `*_LOCAL_*`, `*_REMOTE_*`, `*.orig`) é apagado, não acrescentado ao `.gitignore`.
- Arquivo que não deve ir para o repositório (local, gerado, com segredo) fica fora do commit pelo `.git/info/exclude` do seu clone, que não é compartilhado.
- Esta seção também só é alterada por essas duas pessoas.

## Notas sobre testes

Os testes ficam em `test/<módulo>/` (não ao lado do código-fonte) e seguem o padrão jest com modelos simulados (`jest.mock`), sem banco, sem `.env` e sem subir o `app`: a suíte inteira (`npm test`) roda no pipeline e precisa passar. Modelo e conjunto mínimo de cada gravação na skill `teste-api` do `saxweb-ia`. Testes com banco ficam em `test/integracao/` (`npm run test:integracao`, `npm run test:dourado`).

**Teste de permissão em toda gravação nova (obrigatório)**: toda rota nova ou alterada que grava (POST, PUT, PATCH, DELETE ou ação que altera dados) entra com um teste que chama a rota **sem a permissão** e confere a resposta 403 com o caminho da permissão (`helper.verificarPermissao` simulado devolvendo `false`) e que nada foi gravado. Ao implementar, o teste de permissão faz parte da entrega: escreva-o junto com a rota e não faça commit da gravação sem ele (se o desenvolvedor pedir o commit antes, avise que falta o teste de permissão e escreva-o primeiro). Rota que dispensa permissão (supervisor/acesso restrito, pública ou só de leitura) diz isso no teste ou no `#swagger.description`.

**Teste não depende da data nem da máquina**: data fixa no teste (`agora` simulado) exige o relógio fixo também (`jest.useFakeTimers({ now, doNotFake: [...] })`), senão o teste vence sozinho com o passar dos dias (`test/geral/projeto_portal.test.js` falhou a partir de 18/12/2026); caminho que "não existe no servidor" é montado dentro da pasta temporária do teste, nunca um caminho real como `C:/XKEY-SAX` (`test/compra/produto_lote_fotos.test.js` falhava na máquina que tinha essa pasta).

## Trabalho em equipe (obrigatório)

- **Fluxo de cada implementação (obrigatório)**: antes de começar, atualize a master local (`git checkout master` + `git pull --no-rebase` do `origin`) e crie o ramo da tarefa a partir dela: `git checkout -b tarefa/<nome-da-tarefa>` (curto, minúsculas e hífens, ex.: `tarefa/conhecimentos-transporte-qive`). Todas as alterações e commits ficam nesse ramo. Ao terminar, commit no ramo e `git push -u origin tarefa/<nome-da-tarefa>`. **Nunca** faça commit, merge ou push na master: ela só recebe o ramo pelo pull request revisado.
- **Pastas lado a lado**: todos os repositórios ficam na mesma pasta, com estes nomes: `api`, `saxweb3.0`, `saxweb-aplicativo`, `sax-separacao`, `newsax` (desktop, só consulta: será descontinuado e não recebe testes) e `saxweb-ia`. Use caminhos relativos entre eles (`../api`, `../newsax`), nunca o caminho da máquina de alguém.
- **Skills e decisões da equipe**: ficam no repositório `saxweb-ia` (plugin do Claude Code: `/plugin marketplace add` + `/plugin install saxweb-ia@xkey`). Procedimentos (ambiente, levantamento do desktop, revisão do banco, script de banco, permissão nova, tela de listagem/cadastro, testes, post da wiki, entrega) e o conhecimento de cada módulo (`dominio-*`) estão lá. Decisão aprovada e regra nova entram por pull request em `saxweb-ia/decisoes/` (ou em `api/docs/<assunto>/`), não na memória pessoal.
- **Numeração reservada antes de usar**: código de permissão (faixa 1000+) em `saxweb-ia/registro/permissoes.md` e versão de script do desktop em `saxweb-ia/registro/versoes_script.md`.
- **Ramo por tarefa e pull request**: nada vai direto para o ramo principal. Ramo `tarefa/<assunto>`, pull request no Bitbucket, pipeline verde (`bitbucket-pipelines.yml`) e revisão de outro programador antes do merge. **Revisor do pull request**: pull request do desktop (`newsax`) tem sempre o André como revisor; da API (`api`) ou do front do SAX Web (`saxweb3.0`), sempre o Thiago. Em 17/11/2026 um commit enviado direto para a master, sem pipeline, montava SQL ao carregar um arquivo e deixou a API fora do ar para todas as empresas: o pipeline e a revisão existem para pegar isso antes do servidor.
- **Link do chamado em toda alteração (obrigatório)**: toda alteração atende a um chamado do Xkey Chamados ou tem uma justificativa. **Antes de começar a alterar código e de novo antes de cada commit**, se o link ainda não foi informado nesta conversa, pergunte ao desenvolvedor: "Qual é o link do chamado desta alteração?". Não altere nem faça commit sem a resposta.
  - **Com chamado**: acrescente no fim da mensagem de commit a linha `Chamado: https://app.xkeysti.com.br/v2/chamados/details/<número>` (uma linha para cada chamado atendido; em todo commit da tarefa). Quando o ramo entra na master, o webhook do Bitbucket no saxwebv2 (`Bitbucket_webhook`) grava no chamado o diálogo interno "Atualização disponível para testes" (repositório, desenvolvedor e commits) e passa o chamado para "Aguardando Testes com o Cliente".
  - **Sem chamado**: o desenvolvedor diz sobre o que é a alteração, e a mensagem de commit leva a linha `Sem chamado: <tipo>: <sobre o que é, em uma frase>`, com o tipo entre `Refatoração`, `Correção de bug sem chamado`, `Melhoria interna`, `Testes` e `Documentação` (ex.: `Sem chamado: Correção de bug sem chamado: baixa parcial gravava o desconto duas vezes`). Não invente o tipo nem o motivo: pergunte. Bug que afeta cliente costuma ter chamado; na dúvida, pergunte se não é melhor abrir um.
  - Esqueceu a linha: `git commit --amend` antes do push, ou um commit novo com a linha. O QA avisa o ramo sem link e sem justificativa.
- **Ramo atualizado com a master antes do envio**: `git fetch` + `git merge origin/master` no próprio ramo, conflitos resolvidos ali e `npm test` de novo, antes do push e de novo antes de pedir o merge. Em 23/11/2026, 17 de 24 ramos chegaram em conflito, todos em arquivos compartilhados (`filtro_salvo.js`, `grid_preferencia.js`, `utils/parametros_catalogo.js`, `demo/gerar_dados.js`, `demo/README.md`, `module.exports` de `services/estoque/movimento.js`/`lotes.js` e `services/financeiro/baixa/comissao.js`). Como resolver sem quebrar: skill `entrega` do `saxweb-ia`, seção "Conflitos em arquivos compartilhados".
- **Evitar conflito em arquivo compartilhado (obrigatório)**: em 14/12/2026, 11 de 38 ramos da API e 9 de 33 do front entraram em conflito entre si. Nenhum conflitava com a master; todos acrescentavam linhas no mesmo ponto das listas comuns ou criavam o mesmo arquivo. Para não acontecer:
  - **Lista comum** (`endpoints.js`, `demo/gerar_dados.js`, `demo/README.md`, `utils/parametros_catalogo.js`, `module.exports` de serviço compartilhado): acrescente no lugar do assunto (ordem alfabética ou ao lado da tela irmã), **nunca no fim do bloco** nem logo depois da linha que outro ramo aberto acabou de acrescentar. Em `parametros_catalogo.js`, a constante nova (`const X_EMPRESA = { ... };`) fica inteira, com o próprio `};`, longe das outras novas, e a entrada em `ASSUNTOS` vai em linha própria.
  - **Arquivo novo com nome de módulo**: antes de criar arquivo em pasta compartilhada (`demo/dados/`, `docs/`, `test/<módulo>/`, `utils/`), confira se outro ramo aberto já usa o nome (`git fetch` + `git log --all --oneline -- <caminho>`) e prefixe com o módulo (`demo/dados/previsto_realizado_contabil.js`, não `previsto_realizado.js`, que já era do Financeiro).
  - **Mesmo item em dois ramos** (permissão, parâmetro, rota): antes de mudar a descrição de uma permissão ou de um parâmetro que já existe, procure nos ramos abertos (`git log --all --oneline -S"'169' =>"`). Se outro ramo já mexe nele, combine com o colega ou mude só depois que o dele entrar na master.
  - **Documentação** (`swagger_output.json`, `swagger_integracao.json`): todo ramo regenera os dois inteiros, por isso o conflito é certo. Nunca resolva à mão. Configure uma vez no seu clone `git config merge.ours.driver true` e acrescente `swagger_output.json merge=ours` e `swagger_integracao.json merge=ours` em `.git/info/attributes`. O merge passa a ficar com o seu lado e você roda `npm run doc` logo depois, antes do commit do merge.
  - **Ramo pequeno e curto**: atualize com a master todo dia (`git merge origin/master`), entregue por tela ou etapa e não empilhe um ramo sobre outro que ainda não entrou na master.
  - **Constante de outro módulo**: serviço não importa constante de um controller (o controller carrega o banco e quebra os testes de quem o simula, como `ORIGENS` em `services/contabil/inventario.js`). Leve a constante para `utils/` num arquivo sem banco (ex.: `utils/produto_origens.js`).
- **Verificações antes do envio**: `npm test` precisa passar inteiro (o pipeline roda a mesma suíte, sem banco e sem `.env`) e `npm run doc:conferir` precisa dizer que a documentação está em dia (ver "Documentação da API"). Toda gravação nova tem teste de 403 (sem permissão), 422 (campos inválidos), 409 (vínculo), filial não liberada e auditoria — ver a skill `teste-api`. Teste que quebrou por mudança sua é corrigido na mesma entrega.
- **Quebras de linha**: o `.gitattributes` (`* -text`) impede o git de converter; mantenha cada arquivo como está (CRLF ou LF) e confira o diff com e sem espaços antes do commit.

## Referência a arquivo `.pas` (SAX desktop)

O desktop (Delphi) fica em `../newsax` (ramo `develop`, arquivos em ISO-8859-1). Ele é a fonte das regras e dos nomes de coluna do banco, **só para consulta**: será descontinuado, não recebe testes nem recursos novos além do indispensável.

Quando o usuário citar um arquivo `.pas` (ex.: `uUsuario.pas`), procure-o em `../newsax/Forms And Units` **e em todas as suas subpastas** (ex.: `../newsax/Forms And Units/_Shared/entidade/uUsuario.pas`). Não conclua que "não há referência" a um campo, tabela ou regra sem ter aberto o `.pas` citado.

- Localize o arquivo pelo nome (`find ../newsax -iname "<nome>*"`) em vez de varrer o desktop inteiro com `grep -r`: a pasta é grande e a busca recursiva estoura o tempo limite.
- Cuidado com cópias do mesmo nome em outras pastas (ex.: `../newsax/Projetos/TryIcon/lib/Units/`): vale a de `Forms And Units`, salvo se o usuário indicar outra.
- Os `.pas` estão em ISO-8859-1 com CRLF: pesquise por nome de coluna e de campo (ex.: `grep -niE "CELULA" uUsuario.pas`).
- Confira o `.pas` antes de criar ou renomear coluna, e confirme na base de testes quando houver dúvida.
