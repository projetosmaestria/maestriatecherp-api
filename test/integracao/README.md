# Testes de integração da baixa de recebimentos (MySQL de verdade)

Os testes de `test/financeiro` usam um banco simulado (`banco_falso.js`): não pegam erro de SQL, transação/trava nem
diferença com o que o SAX desktop grava. Estes testes sobem a API **em processo** (supertest sobre o `app`, `NODE_ENV=test`)
apontada para bancos **descartáveis** `itbaixa_*` no MySQL local e fazem as baixas e os estornos reais
(`POST /baixa_titulos`, `/baixa_titulos/estorno`, `GET /baixa_titulos/preparar`), pelo serviço único
`services/financeiro/baixa/`.

Nunca gravam em `engepad_*` nem em `demo_*` (o prefixo precisa começar com `it`; `conexao.js` recusa os outros).

## Como rodar

```bash
cd /Users/rodneyfarias/api
npm run test:integracao        # recria itbaixa_*, roda test/integracao e apaga os bancos no fim (≈ 30 s com a máquina livre)
scripts/testar_baixa.sh        # antes do commit: test/financeiro (unidade + trava) + integração; sai com erro se falhar
```

O `npm test` comum não roda estes testes (os arquivos terminam em `.integracao.js`, fora do `testMatch` padrão).

Os dois comandos rodam o jest com `node --no-turbo-escape`: no Node 20, com a API carregada no processo do jest, uma
compilação de fundo do V8 (escape analysis) às vezes não termina e o processo fica preso no `process.exit` consumindo CPU
(visto com `sample` no macOS). Rode sempre pelos comandos acima, não com `npx jest` direto.

| Variável | Para quê |
|---|---|
| `INTEGRACAO_DB_HOST` / `INTEGRACAO_DB_PORT` | MySQL dos testes (padrão `127.0.0.1:3307`, o container `mysql56`) |
| `INTEGRACAO_DB_USER` / `INTEGRACAO_DB_PASSWORD` | credenciais (padrão `DB_USER`/`DB_PASSWORD` do `.env` da API) |
| `INTEGRACAO_PREFIXO` | prefixo dos bancos de teste (padrão `itbaixa`) |
| `INTEGRACAO_ORIGEM` | de onde a estrutura é copiada (padrão `demo`, que tem a estrutura dos `engepad_*`) |
| `INTEGRACAO_ESTRUTURA` | arquivo de estrutura exportado (CI, sem `demo_*`): ver abaixo |
| `INTEGRACAO_MANTER=1` | não apaga os bancos no fim (para investigar uma falha) |
| `INTEGRACAO_REUSAR=1` | usa os bancos como estão (o `testar_baixa.sh` recria uma vez antes) |
| `INTEGRACAO_DIFERENCAS=1` | mostra, em cada ciclo, as diferenças toleradas entre "antes da baixa" e "depois do estorno" |

Rodar um arquivo ou um teste: `npm run test:integracao -- test/integracao/agrupamento -t "parcial"`.

## Peças

| Arquivo | O que faz |
|---|---|
| `banco/estrutura.js` | recria `itbaixa_*` copiando a estrutura (tabelas, views, triggers do desktop) de `demo_*` com `CREATE` gerado por `SHOW CREATE` (≈ 6 s, 1.308 tabelas) e os catálogos de permissões e parâmetros; `exportar F` grava a estrutura num arquivo `.json.gz` e `criar --de-arquivo F` recria a partir dele; `apagar` |
| `banco/cenario.js` | dados mínimos fictícios: empresa, parâmetros, colaboradores (1 supervisor; 3 Rafael sem as permissões de ajuste; 4 Juliana e 6 Marcos com todas; 7 Paula com 102.25 sem 102.17), contas (10 banco, 11 Pix, 12 sem Pix, 20/21 caixas), cartões (débito, crédito administradora, crédito loja 3x), tipos de recebimento (Dinheiro, Boleto com juros/multa e planos próprios, Sem movimento), plano financeiro; `novoCliente`, `novoTitulo`, `agrupar` por cenário |
| `ambiente.js`, `preparar.js`, `encerrar.js`, `saida.js` | variáveis da API (banco único `itbaixa`, `MULTI_EMPRESA=N`, sem cron), criação e remoção dos bancos; `saida.js` guarda o resultado e o `encerrar.js` termina o processo com o código certo (com a API em processo o jest às vezes ficava rodando depois do "Force exiting") |
| `api.js` | chamadas à API como um colaborador (JWT + token de aplicação de teste) e rotinas do caixa pelo serviço (abrir, transferir dinheiro, fechar, encerrar, conciliar) |
| `invariantes.js` | invariantes conferidos direto no banco e a "foto" das tabelas da baixa |
| `ciclo.js` | baixa → invariantes → estorno → invariantes → "voltou ao estado anterior" |
| `baixa_receber.integracao.js` | cenários de todas as espécies, permissões, recusas do estorno e concorrência |
| `agrupamento.integracao.js` | título gerado por agrupamento/desmembramento |
| `referencia.js`, `comparacao_desktop.integracao.js`, `referencias/` | comparação com o desktop |

## Invariantes (conferidos depois de cada baixa e de cada estorno)

1. Crédito do cliente: `cad_clie.CREDITO` = soma de `cred_clie` (C − D); `CRED_LIBERADO` e saldo nunca negativos.
2. Conta: `ct_mvto.SALDO_SISTEMA` = soma de `mv_conta`; `SALDO_CONCILIADO` = soma dos conciliados.
3. Caixa: `SALDO_DINHEIRO`, `SALDO_PIX`, `SALDO_CARTAO`, `SALDO_CREDITO`, `SALDO_CHEQUE` de cada sessão = recalculados dos lançamentos.
4. Nenhum vínculo órfão (`caixas_mvtos`, `contas_mvtos`, `contas_cheques`, `contas_cartoes`, `contas_cred`, `caixas_cred` → lançamento e título existentes).
5. Nenhum lançamento da baixa sem vínculo (mv_caixa D/X/R/C/S/T de crédito, mv_conta fora transferências/encerramento, cheque, recebível de cartão, crédito fora o antecipado).
6. Títulos: pago ⇔ data; `VALOR_PAGO` = `VALOR − DESCONTO + JUROS + VALOR_MULTA + ACRESCIMO` (fora originadores de agrupamento); em aberto sem `COD_CAIXA` nem vínculos; `COD_CAIXA` de sessão existente e com `caixas_mvtos`.
7. Por `COD_BAIXA`: título em uma baixa só; no caixa, os lançamentos (D, X, R, C, S, T) fecham com o valor pago, o Pix do caixa = Pix da conta e o cartão do caixa = recebíveis; na conta, conta + cheques + cartões + crédito usado − crédito gerado = valor pago.
8. Agrupamento: em cada grupo, soma do `VALOR` dos originadores = soma do `VALOR` dos títulos gerados.
9. Baixar + estornar devolve as tabelas da baixa (`ct_receb`, `ct_mvto`, `mov_caixa`, `cad_clie`, `mv_caixa`, `mv_conta`, vínculos, `cheques`, `cartao_mvtos`, `cred_clie`, `comis_pgto`, `pendencias_integracao`) ao estado anterior, ignorando códigos automáticos. Diferenças toleradas, iguais às do desktop: `VALOR_MULTA`, `VALOR_ORIGINAL`, `CLIENTE_CREDITO_ID` e `RECEBIMENTO_ANTECIPADO` do título; restante da parcial; crédito/débito do Antecipar; renumeração do grupo e `PARCIAL = 'S'` dos originadores (agrupamento). `INTEGRACAO_DIFERENCAS=1` lista o que foi tolerado.

## Defeitos encontrados

Corrigidos em 04/11/2026 (os testes passaram a ser normais):

- **Estornos simultâneos no mesmo caixa deixavam `SALDO_*` errados**: o estorno não usava a trava do `COD_BAIXA` e regravava os
  saldos sem ver o lançamento excluído pelo outro estorno (ex.: gravado 600,00, calculado 500,00). Agora o estorno usa a mesma
  trava da baixa (`baixa.estornar` e `receber.estornar`, exceto a prévia e quando quem chama passa a transação).
- **Estorno do uso de crédito não devolvia o `CRED_LIBERADO`**: agora devolve o `CREDITO` e o `CRED_LIBERADO` (o liberado não
  passa do saldo).

Conferido com o desktop: o estorno **mantém o `VALOR_MULTA`** da baixa (o desktop zera só valor pago, data, desconto, juros e
caixa — `u_consultaReceber.pas`); o teste confere esse comportamento.

## Tempo

Com a máquina livre: criação dos bancos ≈ 6–10 s, os 61 testes ≈ 20 s. A criação das 1.308 tabelas depende do MySQL do
container: com o Docker disputando CPU chegou a 95–107 s, e a primeira consulta em `information_schema` depois disso (a
baixa parcial lê as colunas de `ct_receb` por lá) pode levar dezenas de segundos — por isso o tempo limite de cada teste é
de 180 s.

## Comparação com o SAX desktop

`comparacao_desktop.integracao.js` compara, campo a campo, o que a web grava com o que o desktop gravou no mesmo cenário
(ignorando códigos, chaves de ligação, usuário, histórico e documento; datas viram dias a partir da baixa, ex.: `D+30`).
Sem arquivos em `referencias/`, o bloco web × desktop fica em `skip`; o teste "web × web" confere a própria comparação.

### Roteiro para gerar as referências

1. Crie o banco do desktop com a mesma base dos testes e um título `REF-<cenário>` por cenário:
   `node test/integracao/referencia.js preparar` (bancos `itdesk_*`; outro prefixo com `REFERENCIA_PREFIXO=itxxx`).
2. Aponte um SAX desktop de teste para os bancos `itdesk_*` (mesmo servidor MySQL). Defina a senha dos colaboradores 1
   (supervisor, baixas sem caixa na conta 10) e 4 (Juliana, baixas no caixa 20) pelo próprio desktop.
3. `node test/integracao/referencia.js listar` mostra o que fazer em cada cenário. No desktop, em Financeiro > Recebimentos,
   localize o documento `REF-<cenário>` e faça a baixa exatamente como descrito (com o caixa 20 aberto pela Juliana nos de caixa).
4. Exporte: `node test/integracao/referencia.js exportar todos` (grava `referencias/<cenário>.json` com o que o desktop gravou).
5. No desktop, estorne a baixa de cada `REF-<cenário>` (consulta de recebimentos > Estornar baixa) e exporte de novo com
   `node test/integracao/referencia.js exportar todos --estorno` (acrescenta `depois_estorno` no mesmo arquivo).
6. Rode `npm run test:integracao`: cada referência vira um teste; as diferenças aparecem como
   `tabela[linha].COLUNA: desktop X × web Y`. Diferença intencional (documentada no serviço) entra na lista `IGNORAR` de
   `referencia.js` com o motivo; as demais são defeitos.
7. Revise e faça o commit dos `.json` (não têm dados de cliente: a base é fictícia).

## Execução automática (CI)

`pipeline_proposta.yml` é uma proposta de `bitbucket-pipelines.yml` (não ativada) com MySQL 5.6 como serviço. Como no CI não
existe `demo_*`, a estrutura vem de um arquivo exportado: `INTEGRACAO_ORIGEM=demo node test/integracao/banco/estrutura.js
exportar test/integracao/estrutura.json.gz` (≈ 1.300 tabelas; refaça quando a estrutura mudar) e faça o commit do arquivo.
