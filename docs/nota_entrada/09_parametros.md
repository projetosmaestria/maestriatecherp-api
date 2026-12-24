# Nota de entrada: parâmetros e liberações do desktop

Entregue em 24/12/2026, pelo levantamento dos parâmetros lidos por `TForm_NF` (`VENDAS/NF.pas`). Sem script de banco e sem permissão nova.

| Regra | No desktop | No SAX Web e no aplicativo |
|---|---|---|
| Lista de fornecedores do colaborador (`FORNECEDOR_COLABORADOR`) | Recusa o fornecedor bloqueado | A API recusa ao gravar (422) |
| Setor de estoque | Só ativo e vinculado ao comprador da nota, salvo com a 050.08 | A API recusa setor inativo ou não vinculado ao **usuário logado**, quando a nota movimenta estoque |
| Setor só da empresa (`SETOR_ESTOQU_FILIAL_SELECIONADA`) | Filtra a busca de setor | Filtra a busca. Antes, a tela do computador filtrava sempre |
| Data de entrada | Muda com a 032.03 | Campo novo, da data de emissão até hoje, com a 032.03 |
| Agrupar produto repetido (`AGRUPA_PRODUTOS_VENDA`) | Soma a quantidade na linha existente | A tela soma, na mesma unidade |
| Código do produto (`COD_PROD_COMPRA`) | Código usado para localizar e mostrar | Mostrado nos itens, abaixo da descrição |
| Tipos de pagamento por empresa (`TIPO_PGTO_FILIAL_ORCAMENTO`) | Filtra pela empresa | Já filtrava, sempre |

## Regras

- **Setor:** quem não tem setor vinculado, supervisor, acesso restrito e quem tem a 050.08 usam qualquer setor ativo.
- **Data de entrada:** o estoque, os serviços e a última compra do produto usam essa data. O balanço de inventário é conferido nela.
- **Aplicativo:** não tem o campo e envia a data do aparelho. Sem a 032.03, ou com data futura, vale a de hoje: a virada do dia ou o fuso não barra a nota.
- **Produto repetido:** a soma vale nas empresas com "Bloquear produto repetido" (`VER_REPETIDO`) e mantém o preço da linha. Não soma em unidade diferente nem em item de XML, de pedido ou de nota de origem; nesses casos o produto continua bloqueado. A API continua recusando a nota com o produto em duas linhas.

## API

| Rota | Mudança |
|---|---|
| `GET /faturamentos/entrada/parametros` | Nova: `agrupar_repetido`, `setor_da_empresa` e `codigo_produto` (032.01) |
| `GET /faturamentos/entrada/codigos?produtos=` | Nova: código de cada produto conforme o parâmetro (032.01) |
| `POST /faturamentos` | Confere fornecedor, setor e `dt_saida_entrada` |

## O que fica só no desktop

- **Permuta:** exigir e repetir identificação interna (`EXIGIR_ID_INTERNA`, `REPET_IDINTERNA`).
- **Sem uso na amostra consultada:** várias moedas (`UTILIZA_MULTIPLAS_MOEDAS`) e multifaturamento (`MULTI_FATURAMENTO`).
- **Localização do produto:** janela de referências, referência criada pelo código de barras e listagem de padronizados.
- **Menu próprio da tela:** as ações ficam nos itens, nas ações em lote e no Gerenciador de faturamentos.

## Código

`services/financeiro/nota_entrada_parametros.js`, chamado por `faturamento_entrada.js`. No front, `financial/billings/utils/parametros_nota.js`. Testes: `test/financeiro/nota_entrada_parametros.test.js`.
