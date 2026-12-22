# DARF da CBS

Geração do DARF da CBS pela API da Apuração Assistida da Receita, sem tela própria:

- **saldo do período** (contribuinte, API `pcont`): botão "Gerar DARF" na faixa do período da tela **Débitos de CBS**
  (`debitos_cbs.md`), permissão **1060.05**;
- **notas do fornecedor** (adquirente, API `rad`): botão "Gerar DARF" para as notas marcadas em "Aguardando o
  fornecedor" na tela **Créditos de CBS/IBS** (`creditos_cbs_ibs.md`), permissão **1052.07**.

As duas telas têm o botão "DARFs" com a lista dos DARFs gerados (ver com 1060.01 e 1052.01, cada tipo na sua tela).

Código: `services/fiscal/darf_cbs/` (`regras.js` puro, `consulta.js`, `receita.js`, `titulo.js`, `conferencia.js`,
`parametros.js`), `controllers/fiscal/darf_cbs.js`, rotas `/darf_cbs`. Banco: `scripts_banco/script_darf_cbs.sql`
(versão do desktop 4.4.5.1). Testes: `test/fiscal/darf_cbs*.test.js`. Demo: `demo/dados/darf_cbs.js` e a Receita
simulada (`demo/receita_cbs_simulada.js`, com `pcont`, `rad` e o PDF).

## Decisões (aprovadas em 22/12/2026)

| # | Decisão |
|---|---|
| 1 | Sem tela nova: "Gerar DARF" na faixa do período (Débitos) e para as notas marcadas (Créditos); botão "DARFs" nas duas, com exportação. |
| 2 | Permissões 1060.05 Gerar DARF do período e 1052.07 Gerar DARF das notas do fornecedor, também no `PERMISSOES.xml` do desktop. A lista usa a consulta de cada tela (1060.01 / 1052.01). |
| 3 | O DARF vale para a raiz do CNPJ: só gera quem tem todas as filiais da raiz liberadas. Os outros veem o botão e recebem o aviso com as empresas que faltam. |
| 4 | Saldo do período: total (saldo devedor segundo a Receita) por padrão; parcial até o saldo. |
| 5 | Documentos pendentes no período: a janela mostra quantos e exige "Conferi com o contador". Avisa, não bloqueia. |
| 6 | Notas do fornecedor: só "Aguardando o fornecedor", até 99 por DARF, de um ou mais fornecedores; total por padrão, parcial por nota; confere o mínimo de R$ 10,00 e chaves repetidas antes de enviar. |
| 7 | Pergunta se abate o valor nos títulos abertos do fornecedor (uma linha por título, na ordem do vencimento). Padrão: abater. O abatimento soma no desconto do título e fica no log do título. |
| 8 | Título a pagar criado com o DARF: favorecido Receita Federal, vencimento = data máxima de pagamento, valor total, histórico "DARF CBS 12/2026" ou "DARF CBS RAD <nº>" com a linha digitável e o PIX, código de barras em `pagamento_titulo` e o PDF em anexo. Caixa "Criar título" marcada por padrão. |
| 9 | Parâmetros da empresa (Empresas > Parâmetros da empresa > Regras das telas > **Contábil: DARF da CBS**): fornecedor Receita Federal, plano financeiro, centro de custo e tipo de pagamento. Sem o fornecedor, o DARF é gerado sem título e a janela avisa. |
| 10 | Quem paga é sempre uma pessoa (PIX ou código de barras no banco). O histórico avisa "fora da remessa de pagamentos": a remessa CNAB recusa códigos de arrecadação (começam com 8). Pagar tributo pela remessa fica fora. |
| 11 | O PDF é baixado e guardado ao gerar (`cbs_darf.PDF` e anexo do título): a Receita não informa a validade do link. |
| 12 | Um DARF em aberto por vez: por período (saldo) ou por nota (notas). "Gerar de novo" exige motivo; o anterior fica "Substituído", o título dele é excluído se não foi pago e o abatimento é desfeito. |
| 13 | Passou da data máxima sem pagamento: "Vencido", e o sino oferece gerar de novo (multa e juros recalculados pela Receita). |
| 14 | A baixa do título é do usuário. A busca seguinte mostra se o saldo caiu → selo "Pago segundo a Receita"; título baixado e a Receita ainda cobrando depois de 3 dias úteis → alerta. A conciliação exata fica para a etapa 2 (pagamentos e recolhimentos). |
| 15 | Conferência do tíquete: na hora (a janela acompanha) e pela rotina de 5 em 5 minutos. DARF não gasta a cota do dia. Sem webhook (`urlRetorno` vazio). |
| 16 | Produção restrita: DARF marcado "Teste", nunca cria título. |
| 17 | Tabelas `cbs_darf` e `cbs_darf_documento`, enums legíveis (`CONTRIBUINTE`/`ADQUIRENTE`; `SOLICITADO`, `GERADO`, `ERRO`, `SUBSTITUIDO`, `VENCIDO`, `PAGO`), auditoria e Log de usuário. |
| 18 | Sino: DARF pronto ou com erro (para quem pediu, quando a janela não acompanhou até o fim), vencendo em 2 dias sem baixa e vencido. |
| 19 | Mais ações: "Ver o DARF" e "Abrir o título"; na lista: baixar o PDF, copiar o PIX e a linha digitável. |
| 20 | Entrega com simulador, demo, testes, Swagger, script com versão do desktop, wiki (posts dos débitos e dos créditos), novidade e artefato. O que a documentação da Receita não responde fica abaixo, em "Conferir em produção restrita". |

## Fluxo

1. `GET /darf_cbs/previa?base&periodo` (saldo) ou `POST /darf_cbs/previa_notas { ids }` (notas): saldo ou crédito a
   apropriar segundo a Receita (a busca mais recente), pendências, empresas da raiz (a matriz sugerida para o título), DARF
   em aberto, se dá para criar o título (`problemas_titulo`) e se é teste.
2. `POST /darf_cbs` com `tipo`, `opcao`, `valor`/`valores`, `conferido`, `abater`, `criar_titulo`, `filial` e, para gerar
   de novo, `substituir_id` + `motivo`. A API refaz a prévia, valida (422 com a lista), barra o DARF em aberto (409 com
   `abertos`), grava `cbs_darf` (e `cbs_darf_documento`) e pede à Receita; responde 201 com o `id`.
3. `POST /darf_cbs/:id/verificar` (a janela chama enquanto espera; a rotina também): situação do tíquete → download do
   JSON → `regras.lerRetorno` → PDF pelo `linkDarfPDF` (só https, ou o simulador local; até 5 MB, começa com `%PDF`) →
   `GERADO`. Depois, numa transação, o título a pagar com o anexo e o abatimento; um problema aqui vira aviso em
   `MENSAGEM` e não desfaz o DARF.
4. Rotina das 08:00 (`conferencia.rodadaAlertas`): vencendo, vencido e baixado sem a Receita confirmar. A cada busca
   diária (`conferencia.atualizarSituacoes`): `PAGO` quando o saldo caiu e `VENCIDO` depois da data máxima.

## API da Receita (DARF)

| | Saldo do período (PCONT) | Notas do fornecedor (RAD) |
|---|---|---|
| Pedido | `POST /apuracao-cbs/v2/pcont/{raiz}` | `POST /apuracao-cbs/v2/rad/{raiz}` |
| Corpo | `{ urlRetorno, pa: "MM/AAAA", opcaoPagamento, valorDarfParcial }` | `{ urlRetorno, chaveDFE: [1..99], opcaoPagamento, valorDarfParcial: [na mesma ordem] }` |
| Retorno | `cdRetorno: DARF_GERADO`, `darf { chavePIX, codigoBarras, linkDarfPDF }`, `informacoesPagamento { dataMaximaPagamento, valorDarfPrincipal, valorDarfMulta, valorDarfJuros, valorDarfTotal }` | igual, sem multa e juros |

Produção restrita usa o prefixo `prr-apuracao-cbs`. Situação e download são os mesmos dos créditos e débitos. Em erro, o
arquivo traz `mensagem` e `dadosInvalidos`, mostrados ao usuário.

O código de barras é gravado como veio (48 posições com os dígitos, ou 44); a linha digitável e o código de 44 posições
são calculados em `regras.linhaDigitavel` / `codigoBarras44` (módulo 10 quando o 3º dígito é 6 ou 7, senão módulo 11).

## Conferir em produção restrita

A documentação da Receita não responde:

- o que acontece ao pedir um segundo DARF para o mesmo período ou nota (o SAX barra e exige "Gerar de novo");
- por quanto tempo o `linkDarfPDF` vale (o SAX guarda o PDF);
- as regras de vencimento, multa e juros do DARF do período vencido (o SAX mostra o que vier);
- quando o crédito da nota do adquirente é liberado depois do pagamento (a busca seguinte mostra);
- se o retorno traz número do DARF (não traz na documentação; o SAX usa o próprio `ID`).

## Servidor

As mesmas variáveis dos créditos e débitos (`CBS_LIBERADO`, `CBS_URL_API`, `CBS_AGENDADO` para as rotinas). O DARF usa a
credencial de Créditos de CBS/IBS > Configuração (1052.06).

## Demo

`demo/dados/darf_cbs.js` (depois dos créditos e dos débitos): cadastra o fornecedor "Receita Federal" e a conta "CBS"
do plano financeiro, grava os parâmetros pela API, gera pelo simulador um DARF parcial do período substituído pelo total
e um DARF de duas notas abatendo o título aberto de uma delas.
