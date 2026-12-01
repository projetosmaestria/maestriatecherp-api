# Conciliação marketplace — etapa 1: base no back-end (11/11/2026)

Etapa 1 da tela nova **Financeiro > Conciliação marketplace** (começando pelo Mercado Livre), seguindo as decisões
aprovadas em `00_decisoes.md`. Nada de tela, nada de baixa: só a estrutura do banco (script **ainda não aplicado**), os
serviços de conexão, leitura e gravação dos movimentos, o casamento com as vendas e as rotas das contas conectadas.
Nenhuma chamada foi feita às APIs reais do Mercado Livre/Mercado Pago, nenhuma conta foi criada e nenhum banco foi
alterado (o script foi testado num banco descartável, apagado no fim).

## 1. O que foi feito

| Peça | Arquivo | O que faz |
|---|---|---|
| Script do banco | `scripts_banco/script_conciliacao_marketplace.sql` | Tabelas novas, ENUM e colunas nas tabelas do desktop, índices, órfãos → NULL, tolerância da empresa, permissão 465.04 (seção 2). Reexecutável. Registrado no `scripts_banco/README.md` como "Ainda não aplicado"; **não** entrou em `versao_script_sax` |
| Configuração | `services/marketplace/mercado_livre/config.js` | Variáveis do `.env` (aplicação da Xkey, chave, instalações); `pendencias()` diz o que falta sem mostrar valores |
| HTTP | `.../http.js` | Única saída para as APIs externas; transporte trocável nos testes (`usarTransporte`); 429/5xx/206 com nova tentativa (espera exponencial com variação ou `Retry-After`); token só no header e nunca na mensagem de erro |
| Criptografia | `.../cripto.js` | AES-256-GCM, chave `MARKETPLACE_CHAVE_CRIPTOGRAFIA` fora do banco, IV novo a cada gravação, contexto da conta como AAD, id da chave no valor gravado (troca de chave com `MARKETPLACE_CHAVE_ANTERIOR`) |
| State do OAuth | `.../estado.js` | `state` assinado (HMAC com chave derivada) com CNPJ, empresa, usuário, instalação, apelido e tela de volta; vale 15 minutos; PKCE S256 com o verificador derivado do próprio state (nada guardado no servidor) |
| OAuth | `.../oauth.js` | URL de autorização, troca do código, renovação (uma tentativa só: o refresh token é de uso único), mensagens para `invalid_grant`, operador sem permissão e aplicação recusada |
| Contas | `.../contas.js` | `marketplace_conta`: listar/obter sem os acessos, gravar a conexão (uma conta do Mercado Livre só numa empresa), desconectar (apaga os acessos), `acessoValido()` com trava `FOR UPDATE` e o novo refresh gravado na mesma transação; conta recusada fica "Autorizar de novo" |
| Relatório de liberações | `.../relatorio_liberacoes.js` | Configuração padrão (as colunas que o leitor usa, CSV, cabeçalho em inglês, GMT-03), criar (202), listar, baixar |
| Leitor | `.../leitor_liberacoes.js` | **O mesmo** para o arquivo da API e o importado (CSV `,`/`;`, XLSX, UTF-8/Latin-1, decimal com ponto ou vírgula): colunas pelo cabeçalho, linhas de saldo separadas e conferência saldo inicial + créditos − débitos = saldo final |
| Faturamento | `.../faturamento.js` | Períodos e detalhes do `/billing/integration` (ML, MP, Full, Flex) com paginação `from_id`, convertidos para movimentos de "Outros" |
| Tipos | `.../tipos.js` | Catálogo dos tipos (venda, tarifas, débitos da venda, outros, saque) e a classificação do `DESCRIPTION` |
| Gravação | `.../movimentos.js` | Chave SHA-256 por movimento e gravação só do que não existe (seção 3); registro do arquivo pelo hash |
| Casamento | `.../casamento.js` | Função pura: pedido → carrinho → referência externa × `cad_orca.PEDIDO_PARCEIRO_PRECODE`, empresa conferida, parcelas em ordem até o valor, tolerância (seção 3) |
| Localização | `.../localizacao.js` | Busca (só leitura) pedidos, notas não canceladas e **todas** as parcelas do título no formato do casamento |
| Orquestração | `.../index.js` | `importarArquivo`, `importarRelatorio`, `importarFaturamento` (ainda sem rota) |
| Rotas | `controllers/financeiro/conciliacao_marketplace.js`, `routes/financeiro/conciliacao_marketplace.js`, `endpoints.js` | `GET /conciliacao_marketplace/contas` (465.01 ou 465.04), `POST /contas/conectar` e `DELETE /contas/:id` (465.04, empresa liberada, auditoria em `marketplace_conta`), `GET /mercado_livre/retorno` (público, conferido pelo state; encaminha para outra instalação só se cadastrada) |
| `.env.example` | — | Variáveis novas **comentadas** (o `dotenv-safe` só exige as não comentadas: nenhuma instalação deixa de subir) |
| Desktop | `newsax/Resources/Permissoes/PERMISSOES.xml` | `<Item>Conectar conta</Item>` como 4ª função do 465 (Latin-1, LF, sem commit). O `FINANCEIRO-TREEVIEW.TRV` já tem o 465 |
| Testes | `test/marketplace/*.test.js` + `test/marketplace/dados/liberacoes_ficticio.csv` | 53 testes sem rede e sem banco (`npx jest test/marketplace`) |

Conferência feita à parte no MySQL local (Docker `mysql56`): bancos `tmpcm_*` com a estrutura do demo, sem dados, o
script rodado duas vezes (a segunda só com avisos "já existe"), vínculos órfãos fictícios viraram NULL e os `0` ficaram;
depois, com dados fictícios, a conexão, reconexão, recusa em outra empresa, acesso, desconexão, a gravação do CSV duas
vezes (6 novos e depois 0) e a busca de pedidos/parcelas com nota cancelada ignorada. Os bancos foram apagados.

## 2. Revisão do banco

Medições do levantamento (`01_desktop_banco.md`, seção 9): as tabelas da rotina estão **vazias** na engepad e no demo;
`cad_orca.PEDIDO_PARCEIRO_PRECODE` tem 11 preenchidos, 0 repetidos, índice `IDX_PEDIDO_PARCEIRO_PRECODE`; nenhum órfão
nos vínculos medidos. A base real do Mercado Livre (banco DP, Grupar) foi medida em seguida, só leitura: seção 6.

### Tabelas novas (`${DB_PREFIX}_principal`, só do SAX Web, utf8mb4)

| Tabela | Chave e unicidade | Índices | Observações |
|---|---|---|---|
| `marketplace_conta` | PK `ID`; único (`PLATAFORMA`, `USUARIO_EXTERNO_ID`) — a mesma conta do Mercado Livre não entra duas vezes | (`EMPRESA_ID`, `SITUACAO`), `CONTA_MOVIMENTO_ID` | `ACCESS_TOKEN`/`REFRESH_TOKEN` criptografados (TEXT); os nomes das colunas caem no filtro de credenciais da API (`utils/credenciais.js`) e nunca saem nas respostas. Situação A/R/D. Conta movimento, conta do saque, fornecedor, tipo de pagamento e tolerância por conta (NULL = a da empresa) |
| `marketplace_arquivo` | PK; único (`CONTA_ID`, `FONTE`, `HASH`) | (`CONTA_ID`, `DATA_INICIAL`) | Relatório da API ou arquivo importado; saldos inicial/final, totais, avisos |
| `marketplace_movimento` | PK; único (`CONTA_ID`, `FONTE`, `CHAVE`) | data, situação, pedido/carrinho/pagamento externos, pedido, título, lote, arquivo | Todas as colunas do levantamento, valores **com o sinal do relatório**, `DADOS` com a linha original (o Mercado Pago apaga depois de 12 meses) |
| `marketplace_parametro` | PK; único (`EMPRESA_ID`, `CONTA_ID`, `TIPO`) | — | Plano, centro de custo, fornecedor e tipo de pagamento por tipo de movimento; `CONTA_ID = 0` = padrão da empresa |

Sem chave estrangeira (regra do projeto: o desktop grava `0` para "sem vínculo"); a API valida os códigos ao gravar.

### Tabelas do desktop alteradas

| Tabela | Mudança | Impacto no desktop |
|---|---|---|
| `conciliacao_financeiro_marketplace` | ENUM `MARKETPLACE` + `MERCADO_PAGO` (no fim); coluna `MARKETPLACE_CONTA_ID` (NULL = lote do desktop); índices `DATA_CONCILIACAO` e `MARKETPLACE_CONTA_ID` | Corrige o defeito 10 (o desktop grava `MERCADO_PAGO`, que hoje falha ou fica vazio). A web grava os lotes como `MERCADO_LIVRE`, valor que o enumerado do desktop conhece (um valor novo levantaria "Enumerado não encontrado" no `uEnumConciliacaoMarketPlace.pas`) |
| `tipo_lancamento_comis_marketplace` | ENUM `LAYOUT_MARKETPLACE_CONCILIACAO` + `PAGAR.ME`, `WEBCONTINENTAL`, `SHOPEE`, `MERCADO_PAGO` (mesma ordem do desktop) | Nenhum; o desktop passa a conseguir gravar esses layouts |
| `conciliacao_mktp_conta_receber` | `MARKETPLACE_MOVIMENTO_ID` (estorno por pedido); `CONTA_RECEBER_ID` aceita NULL; índices lote, título, movimento | Nenhum na lógica (colunas no fim, anuláveis) |
| `conciliacao_mktp_conciliacao_sax` | `MARKETPLACE_MOVIMENTO_ID`; `CONCILIACAO_ID` aceita NULL; índices lote, lançamento, movimento | Nenhum na lógica |
| `comissao_marketplace` | índices `CONCILIACAO_FINANCEIRO_MKTP_ID` e `TIPO_LANCAMENTO_ID` | Nenhum |
| `empresa_parametros` | `marketplace_tolerancia` DECIMAL(15,2) padrão 0,00 | Nenhum (tabela só do SAX Web) |
| `permissoes_funcoes` | 465.01–.03 (só se faltarem) e **465.04 Conectar conta** (`NUMERO_LINHA_ARQUIVO` nulo) | Também no `PERMISSOES.xml`; ao regerar o catálogo, o desktop recria a .04 a partir do arquivo |

Órfãos (nada é excluído): vínculo com lote, título (`ct_receb`) ou lançamento (`mv_conta`) que não existe mais vira
NULL; o `0` do desktop fica. Atenção: o estorno do desktop apaga o `mv_conta` e mantém o vínculo, então depois de um
estorno do desktop o vínculo do lançamento vira NULL ao rodar o script (o lote continua com `DATA_ESTORNO`).

## 3. Regras implementadas

- **Chave do movimento** (liberações): descrição | pagamento (`SOURCE_ID`) | dia da liberação em Brasília | crédito |
  débito | bruto | ocorrência dentro do arquivo. Saldo e tipo de registro ficam de fora para o mesmo movimento dar a
  mesma chave pela API e pelo arquivo do painel (que pode não ter essas colunas); o dia, e não a hora, protege de
  diferença de fuso; parcelas liberadas em dias diferentes continuam distintas. Faturamento: id do detalhe da cobrança.
- **Datas**: gravadas em hora de Brasília (UTC−3); a configuração do relatório pede `GMT-03`.
- **Sinais**: valores como vêm no relatório (tarifa negativa na venda, positiva na devolução). A etapa 2 decide o
  lançamento pelo sinal; não repete o `Abs()` do desktop (defeito 8).
- **Casamento** (decisões 3, 7 e 8): só os movimentos do tipo venda; pedido → carrinho → referência externa; vários
  movimentos do mesmo pedido/carrinho somam; empresa do pedido = empresa da conta; parcelas em aberto em ordem (parcela,
  vencimento) até o valor; a liberação que cobre parcelas inteiras casa só com elas (venda parcelada liberada parcela a
  parcela). Diferença até a tolerância vira desconto (faltou) ou acréscimo (sobrou) na última parcela; acima dela fica
  `DIVERGENTE` com a proposta (baixa parcial ou valor maior) para o usuário decidir. Demais situações: `SEM_VENDA`,
  `SEM_NUMERO`, `SEM_TITULO`, `BAIXADO`, `OUTRA_EMPRESA`, `AMBIGUO`, `SEM_VALOR`.
- **Títulos do pedido**: pelo caminho do desktop (pedido → nota → `ct_receb.CHAVE_MVTO`), sem notas canceladas e com
  todas as parcelas (o desktop só olha a parcela 1 — defeito 15).
- **Conexão**: uma conta do Mercado Livre só fica numa empresa (409 com a empresa atual); reconectar a mesma conta
  atualiza a linha. Desconectar apaga os acessos e mantém os movimentos.
- **Retorno do OAuth**: URL única; a instalação vem no state. Outra instalação só recebe o encaminhamento se estiver em
  `MARKETPLACE_INSTALACOES` (sem redirecionamento aberto); a volta à tela só para endereço HTTPS informado ao conectar
  (dentro do state assinado). A auditoria do retorno é gravada em nome de quem iniciou a conexão.

### Pontos que a documentação não confirma (testar com a primeira conta real)

1. Se o token do OAuth do Mercado Livre vale em `api.mercadopago.com/v1/account/release_report` (se não valer, será
   preciso a autorização do Mercado Pago também — o desenho de `marketplace_conta` comporta uma segunda plataforma).
2. Método do `/release_report/list` (implementado GET) e formato de `frequency` na configuração.
3. Nomes das colunas quando o arquivo é exportado do painel em português (o leitor espera o cabeçalho em inglês, como
   o desktop) e se o arquivo do painel traz `ORDER_ID`/`PACK_ID`.
4. Campos do detalhe do faturamento (id do detalhe, valor, data): o mapeamento tem alternativas e guarda a linha original.
5. Como aparecem no relatório o carrinho com um pagamento só e a liberação por parcela (PNF).

## 4. O que falta para a etapa 2

1. **Tela** no padrão do CLAUDE.md (listagem dos movimentos com prévia, filtro avançado, colunas, exportação,
   histórico, post na wiki) e a conexão pela **Loja de integrações** (marcar `mercadolivre` como refeita em
   `utils/integracoes_catalogo.js`, tela de contas com Conectar/Desconectar e os parâmetros da conta).
2. Rotas de importação (arquivo e API), sincronização diária por cron (`bancoEmpresa.paraCadaEmpresa`) com reprocesso
   dos últimos dias, e a configuração do relatório ao conectar.
3. **Baixa** pelo serviço único (`services/financeiro/baixa/`): título pelo valor bruto na data de liberação, na conta
   movimento da conta do marketplace; parcial/desconto/acréscimo pelas funções que o serviço já tem; lote e vínculos nas
   tabelas do desktop (`MARKETPLACE = 'MERCADO_LIVRE'`, `MARKETPLACE_CONTA_ID`, `MARKETPLACE_MOVIMENTO_ID`).
4. **Tarifas** (comissão, parcelamento, frete, impostos, cupom, antecipação) como títulos a pagar já baixados
   (`baixa.gerarPagamentoBaixado`, como a Conciliadora), com plano/centro de `marketplace_parametro`.
5. Débitos depois da baixa (devolução, chargeback, reclamação, frete de devolução) vinculados ao pedido, com aviso;
   "Outros movimentos" com plano padrão; saque como transferência para a conta do banco.
6. **Estorno** por lote e por pedido, desfazendo baixa, tarifas e vínculos (o tipo `ESTORNO` passa a ser usado).
7. Catálogo de parâmetros: `marketplace_tolerancia` em `utils/parametros_catalogo.js` (Parâmetros da empresa > Regras
   das telas) e os padrões por tipo — não incluído agora porque o arquivo está sendo alterado por outra frente.
8. Vínculo manual (pedido sem venda ou sem título), conferência do saldo por período na tela e o faturamento mensal
   do Mercado Livre em "Outros movimentos".
9. Gerador do demo (`demo/gerar_dados.js`) com conta, arquivo e movimentos fictícios para os prints da wiki.
10. `script_conciliacao_marketplace.sql` em `versao_script_sax` quando for aprovado.

## 5. O que depende do usuário

1. **Aplicação no DevCenter do Mercado Livre na conta PJ da Xkey** (uma por conta no Brasil): `Client_Id`, `Secret_Key`,
   permissões funcionais "Vendas e envios" e "Faturamento", escopo `offline_access`, e a **URL de retorno HTTPS** da
   instalação central (ex.: `https://<api central>/conciliacao_marketplace/mercado_livre/retorno`). Se o token não valer
   no Mercado Pago, também a aplicação do Mercado Pago.
2. **Chave de criptografia** gerada e guardada fora do banco (`openssl rand -base64 32`) em cada servidor que grava
   contas; perder a chave obriga a conectar as contas de novo.
3. Lista das instalações com servidor próprio que vão usar a conciliação (para `MARKETPLACE_INSTALACOES` na central).
4. **Banco DP no 192.168.100.241** (Grupar): liberado só para leitura em 11/11/2026 e medido (seção 6). Para testar a
   baixa de verdade será preciso uma cópia do DP num banco de teste (nunca gravar no DP).
5. Um relatório de liberações real (o que o desktop importa hoje) ou uma conta real só leitura, com autorização do
   cliente, para confirmar os pontos da seção 3.
6. Aprovar e aplicar o script (backup antes) e a 465.04 no desktop (commit no `newsax`).

## 6. Base DP (Grupar, 192.168.100.241, só leitura, 11/11/2026)

Só contagens (nenhum token, nenhum dado pessoal copiado; nada gravado). A estrutura das tabelas da rotina é a mesma da
engepad (mesmos ENUM, sem `MERCADO_PAGO`; só a PK nas tabelas de lote e vínculo; `cad_orca` com
`IDX_PEDIDO_PARCEIRO_PRECODE`). O script desta etapa serve sem ajuste.

| O quê | DP |
|---|---|
| Lotes do desktop (`conciliacao_financeiro_marketplace`) | **67** (66 `MERCADO_LIVRE` de 01/2023 a 11/2025, 15 estornados; 1 `B2W` estornado); último processamento em 14/11/2025; conta da baixa 21 em 63 lotes, 0 em 4 |
| `conciliacao_mktp_conta_receber` | 1.375 (todos `BAIXA`); nenhum zero, nulo ou órfão; **45 títulos aparecem em dois ou mais lotes não estornados** (nunca no mesmo lote): a web deve conferir o título pela baixa, não pelos vínculos |
| `conciliacao_mktp_conciliacao_sax` | 4.985 (BAIXA 1.375, COMISSAO 1.368, TARIFA 1.212, FRETE 999, DEVOLUCAO 31); **891 lançamentos órfãos** (884 de lotes estornados — o estorno do desktop apaga o `mv_conta` e mantém o vínculo; **7 em lotes ativos**). Ao rodar o script, esses 891 vínculos ficam com `CONCILIACAO_ID` NULL |
| `comissao_marketplace`, `tipo_lancamento_comis_marketplace` | 0 e 0 (as regras de comissão não são usadas) |
| `integracao_mercadopago` / `integracao_mercadolivre` | 0 / 0 (o layout Mercado Pago do desktop nunca foi usado; as conciliações foram pelo arquivo) |
| `integracao_plug4market` | 5 |
| Pedidos do Mercado Livre (`cad_orca`) | 1.805 com `MARKETPLACE = 'S'` e `PLUG4MARKET = 'S'` (10/2022 a 10/2026), **uma filial**, um canal da Plug4Market (Mercado Livre clássico); todos com `PEDIDO_PARCEIRO_PRECODE` de 16 dígitos começando por 2000; `PLUG4MARKET_ID` é o id do hub (36 caracteres), `COD_EXTERNO` preenchido em 1.803, `MARKETPLACE_INTERMEDIADOR_ID` = 1.735 em todos |
| Full | **225** pedidos com `MERCADOLIVRE_FULFILLMENT = 'S'`: **nenhum tem título a receber** (168 com nota sem título, o resto sem nota) |
| Pedido → nota → título | 1.737 com uma nota não cancelada, 68 sem nota (57 FI, 10 CA, 1 EA), 20 notas canceladas; dos que têm nota, 1.568 com **um título só (parcela 1)**, 169 sem título (os do Full + 1); título = valor da nota em todos, mesma filial, tipo de recebimento 34 em 1.565; 1.463 já baixados, 1.047 deles por lotes do desktop e 416 baixados fora da conciliação |
| Número repetido | 1 número em 4 pedidos (não Plug4Market, filiais 1 e 4, situações RE e FI) |
| AnyMarket | 54.079 pedidos com `ANYMARKET = 'S'` (2019–2021, `MARKETPLACE = 'N'`), **sem número** em `PEDIDO_PARCEIRO_PRECODE` nem `COD_EXTERNO`, intermediador em 9; não há tabela de pedidos da AnyMarket no banco. Ficam fora do casamento (são de antes dos relatórios que o Mercado Pago ainda guarda) |

Conclusões aplicadas:

- **O número gravado é o que o desktop casava com o `EXTERNAL_REFERENCE`** do relatório (1.047 títulos conciliados
  assim); tem o formato de *order id* do Mercado Livre. Se é o *order id* ou o *pack id* do carrinho, o banco não diz
  (os dois têm 16 dígitos e começam por 2000): por isso o casamento tenta pedido, carrinho e referência externa.
- Número repetido: o casamento passou a ficar com o único pedido **da empresa da conta e não cancelado** (antes ficava
  "ambíguo").
- **Full**: situação própria `FULL_SEM_TITULO` (a liberação existe, mas o SAX não gera conta a receber dessas vendas).
- A consulta de localização foi conferida no DP (200 pedidos recentes: 200 linhas, 65 do Full sem título).

## 7. Pontos para decisão

1. **Vendas do Full sem título a receber** (225 pedidos no DP): na liberação, (a) lançar o crédito direto na conta
   Mercado Pago com plano "Vendas Full", (b) gerar o título e baixar na hora, ou (c) só listar. Recomendo (b): mantém o
   contas a receber e o DRE iguais às vendas convencionais.
2. **Tolerância padrão** da empresa: 0,00 no script. Recomendo 0,05 (diferenças de centavos de arredondamento).
3. **Uma conta do Mercado Livre em duas empresas**: hoje recusado (409). Recomendo manter.
4. **Órfãos do estorno do desktop** (891 no DP): a regra do projeto faz o script deixar NULL. Recomendo manter; o lote
   estornado continua identificado por `DATA_ESTORNO`. Os 7 de lotes ativos vão para a lista de defeitos do desktop.
5. **Estorno pelo desktop de um lote feito pela web**: o desktop apaga o lançamento e devolve o saldo, mas não apagaria
   os títulos a pagar das tarifas gerados pela web. Recomendo, na etapa 2, a web gravar as tarifas no vínculo como
   `TARIFA`/`COMISSAO`/`FRETE` (o desktop desfaz o lançamento) e a tela avisar; ou bloquear no desktop o estorno de lote
   com `MARKETPLACE_CONTA_ID` preenchido (exige ajuste no desktop).
6. **Títulos em dois lotes ativos** (45 no DP): só informar, ou listar para a equipe conferir. Recomendo listar na
   seção de defeitos do desktop e a web nunca usar os vínculos para decidir se um título está baixado.
7. **Pedidos AnyMarket sem número**: fora da conciliação. Recomendo confirmar que não há venda do Mercado Livre por
   AnyMarket depois de 2021.
