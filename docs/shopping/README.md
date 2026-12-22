# Shopping no SAX Web

Migração do módulo Shopping do desktop (`Forms And Units/SHOPPING`; as regras de cálculo estão em `FuncoesShopping.pas`).

## Etapas

1. Módulo no menu e na tela inicial, boxes com a permissão 704 ou 445.
2. Banco (`scripts_banco/script_shopping.sql`), parâmetros do sistema, boxes com as duas locações e dados do demo.
3. Locações e histórico de boxes.
4. Extras.
5. Ordem de faturamento (condomínio e publicidade).
6. Chamada de capital.

## Como funciona

- O box é o cadastro de imóveis (`boxes`). O módulo é liberado em `empresas_liberacao.shopping`.
- Um box pode ter **uma locação ativa por empresa**: nos clientes, uma empresa cobra o condomínio e a outra a publicidade. `shp_locacoes.ID_FILIAL` diz qual é.
- A locação ativa impede inativar o box, mesmo que seja de uma empresa não liberada ao usuário (nesse caso a mensagem não mostra o locatário).

## Decisões de 22/12/2026

- **Vínculos repetidos** de box e título (`shp_box_ct_receb`): não apagar. A API conta cada título uma vez (`DISTINCT`). Limpeza, só em script separado para a base que os tem.
- **Registros excluídos**: exceção à regra de gravar `NULL`. O código fica gravado e a tela mostra "box excluído".
- **Extra**: o usuário escolhe condomínio ou publicidade; o nome do serviço só sugere.
- Erros do desktop que o SAX Web não repete: extra de crédito (`DEB_CRE = 'C'`) precisa abater; o definitivo é tudo ou nada; locação que não agrupa boleto com vários boxes; estorno com nota transmitida ou boleto registrado é barrado; a locação é excluída por `ID_LOCACAO`.
- O definitivo das etapas 5 e 6 só é liberado depois de comparado com o do desktop. A comparação do faturamento precisa antes dos índices na base usada.

## Locações (etapa 3)

Desktop: `u_consultaLocacoesCondominio.pas` e `u_cadastroLocacaoCondominio.pas`. API: `services/imobiliaria/shp_locacao.js` (`/shp_locacao`).

- Início obrigatório e término opcional. O desktop não mostra as datas e grava as duas com o dia do cadastro: término zerado ou que não passa do início é "não informado".
- Término vencido só avisa. A cobrança segue enquanto a locação estiver ativa.
- Excluir, só sem ordem, prévia, extra ou título (tudo ou nada). Nos outros casos, inativar.
- Inativar com título em aberto do locatário naquela empresa pede confirmação.
- A empresa não muda depois que a locação entra numa ordem. O locatário pode mudar, e a troca vai para o histórico do box.
- Locatário inativo não entra em locação nova. A existente segue, com aviso.
- `boxes.STATUS_LOCACAO` só volta a 0 quando o box não tem locação ativa no Shopping nem na Imobiliária (`services/imobiliaria/box_locado.js`, usado pelos dois).
- O proprietário mostrado é o atual do box, não o gravado em `shp_locacoes_box.ID_SOCIO_PRINC`.
- "Copiar para outra empresa" abre o cadastro novo preenchido, sem a empresa.
- Relatório: permissão 706.05, criada pelo SAX Web.

## Extras (etapa 4)

Desktop: `u_consultaExtrasCondominio.pas`, `u_cadastroExtrasCondominio.pas` e `u_cadastroLotesExtrasCondominio.pas`. API: `services/imobiliaria/shp_extra.js` (`/shp_extra`).

- Uma tela só, para um ou vários boxes, cada um com o seu valor. Um registro por box e parcela, no mesmo lote, tudo ou nada. O número do lote é gerado na API, com o último registro travado (no desktop dois usuários podem repetir o número).
- O valor se repete em cada parcela, como no desktop. Vencimento nos dias 29 a 31 vai para o último dia dos meses mais curtos.
- O usuário escolhe o tipo: `C` condomínio, `P` publicidade ou `M` individual (fora das ordens; o `I` antigo é lido como `M`). A empresa só sugere, pela 1ª letra do `NOME_REDUZ`.
- Situação: `ID_FATUR > 0` é faturado, `ID_ORDEMFATUR > 0` é em ordem, senão em aberto. Só o que está em aberto é alterado ou excluído (tudo ou nada, um a um ou o lote).
- Alterar mantém a empresa, o lote, a parcela e a data de cadastro.
- Crédito (`DEB_CRE = 'C'`) abate: débitos, créditos e saldo em totais separados na tela, no relatório e no lote. Na planilha o crédito sai negativo.
- Locatário: o da locação ativa do box na empresa do extra. Sem locação ativa, o extra é gravado com aviso.
- Lançamento igual em aberto (box, serviço, empresa, vencimento, valor e débito/crédito) pede confirmação (409 com `confirmar`).
- Extras antigos em aberto sem vencimento não foram alterados: o filtro pronto "Em aberto sem vencimento, com valor" mostra os que ainda podem ser cobrados.
- Permissão 179.05 (Excluir) criada pelo SAX Web (`script_shopping_extras_permissao.sql`).
- Faturar e estornar o extra individual (707.07 e 707.08) ficam para a etapa das ordens de faturamento. Até lá, no desktop.

## Histórico de boxes (etapa 3)

Só consulta (`services/imobiliaria/box_historico.js`, `/box_historico`).

- Nas linhas "Adicionado Box: <código>/<número>", o desktop grava em `ID_BOX` o código de outro box ou 0. A API lê o código do texto; o banco não é alterado.
- O locatário mostrado é o atual, por empresa. `boxes.ID_LOJA` não serve: o desktop grava nela o número da locação.

## Parâmetros do sistema (`principal.parametros`, assunto "Shopping")

| Coluna | Uso |
|---|---|
| `SERV_CONDOMINIO`, `SERV_PUBLICIDADE` | serviço das notas de cada tipo de ordem; sem ele a ordem não é gravada (não aceitam nulo: em branco é 0) |
| `SERV_CHAMADACAPITAL` | serviço da chamada de capital; sem ele a ordem não é gravada |
| `CLIENTE_DIFER_CHAMADACAPITAL` | cliente que recebe a diferença entre o valor da ordem e a soma calculada. O desktop soma a diferença à cobrança desse cliente **na própria ordem**: se ele não estiver nela, a diferença se perde |
