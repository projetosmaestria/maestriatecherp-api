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
- Faturar e estornar o extra individual (707.07 e 707.08): ver "Ordens de faturamento".

## Ordens de faturamento (etapa 5)

Desktop: `u_consultaOrdensFaturCondominio.pas`, `u_cadastroOrdensFaturCondominio.pas` e `FuncoesShopping.pas`. API: `services/imobiliaria/shp_ordem_fatur.js` (cadastro e prévia), `shp_ordem_faturamento.js` (definitivo, estorno e extra individual) e `shp_ordem_calculo.js` (contas, sem banco). Rotas `/shp_ordem_fatur`, `/shp_extra/faturar` e `/shp_extra/:id/estornar`. Nenhuma mudança no banco.

Cálculo

- Box = valor da ordem x coeficiente (condomínio ou publicidade). Com locação ativa na empresa, paga o locatário. Sem locação, cada proprietário paga a sua quota.
- Centavos: regra do desktop (de 1 em 1, nas linhas de proprietário único com 11 a 89 centavos). O que não couber aparece como diferença e **impede o definitivo**.
- Entram os extras do tipo e da empresa da ordem com vencimento até o dela. O crédito abate a cobrança do mesmo box. Se cobrir tudo, o box fica fora da ordem, o extra continua em aberto e a prévia avisa.
- Impostos como no desktop: ISS, INSS e IRRF, só com a transação tributada. Sem IBS/CBS por enquanto.

Situações

- Alterar a ordem apaga a prévia. Mudança em locação, extra ou box deixa a prévia desatualizada: a API refaz a conta ao ler e ao faturar e compara com a gravada.
- **Impedem** o definitivo: proprietário sem cliente vinculado, locatário que não existe, box sem locação e sem proprietário, diferença de rateio. **Só avisam**: quota ou coeficientes diferentes de 100% (a diferença que eles causam no total impede).
- Definitivo tudo ou nada, com a ordem e a série travadas. Uma nota por locação que agrupa, por box das demais e por proprietário. Cada nota leva **só os itens dos seus boxes** (o desktop repetia os de todos os boxes da locação; as notas antigas não foram corrigidas).
- A empresa precisa do tipo de recebimento padrão (`REC_PADRAO`) quando a transação gera financeiro: `ct_receb.TIPO_RECEBIMENTO` tem chave estrangeira.
- Estorno barrado com título recebido, agrupado, descontado, com boleto registrado ou em remessa, ou nota transmitida. O número da série não volta.
- Excluir só ordem não faturada (tudo ou nada). Ordem repetida (empresa, tipo e vencimento) pede confirmação.
- Extra individual (tipo `M`): os escolhidos de um box viram uma nota do locatário ou, sem locação, do proprietário principal. O estorno reabre todos os extras da nota.

Comparação com o desktop (22/12/2026, só leitura, 33 ordens com prévia, 8.162 notas): 7.600 iguais. As outras 562 têm causa conhecida: itens repetidos pelo desktop, título alterado pela baixa parcial, uma ordem refeita à mão depois de faturada e uma com vínculos de notas que não existem mais.

## Ordens de chamada de capital (etapa 6)

Desktop: `u_consultaOrdensChamadaCapital.pas`, `u_cadastroOrdensChamadaCapital.pas` e `FuncoesShopping.pas` (`ChamadaCapitalPrevia`, `ChamadaCapitalDefinitivo`). API: `services/imobiliaria/shp_chamada_capital.js` (cadastro, prévia, definitivo e estorno) e `shp_chamada_calculo.js` (contas, sem banco). Rotas `/shp_chamada_capital`. Permissão 719 (`.01` a `.08`, já existiam no desktop). Índices em `scripts_banco/script_shopping_chamada_capital.sql`.

Divide um valor entre os **proprietários** dos boxes ativos (de todas as empresas) e gera só títulos no contas a receber, sem nota.

- Box = valor da ordem x `COEF_CHAMADACAPITAL`. Vários proprietários dividem pela quota (`box_socios.QUOTA_SOCIO`) e o último fica com o resto; quotas que não somam 100% só avisam.
- Os coeficientes dos boxes ativos precisam **somar 1** (7 casas) para gerar a prévia. O desktop arredonda a soma para inteiro antes de conferir e aceita, por exemplo, 0,6. A tela mostra a soma atual.
- A diferença de centavos vai inteira para uma linha do cliente `CLIENTE_DIFER_CHAMADACAPITAL`. Se ele não estiver na ordem, a diferença aparece e **impede o definitivo** (no desktop ela se perde).
- **Impedem** também: box com coeficiente e sem proprietário, proprietário sem cliente e cliente sem endereço, número ou cidade.
- Alterar a ordem apaga a prévia. Mudança em box, proprietário ou cliente deixa a prévia desatualizada: a API refaz a conta ao ler e no definitivo e compara com a gravada.
- Definitivo tudo ou nada, com a ordem travada. Um título por proprietário (`cad_forn.AGRUP_CHAMADACAP = 'S'`) ou um por box. O desktop, ao agrupar, junta os boxes de todas as prévias do proprietário; o SAX Web, só os da própria ordem.
- Documento `CAP<ordem>/<cliente>[/<box>]`, com `-2`, `-3`... só quando repete (dois proprietários com o mesmo cliente).
- O título não mexe na primeira nem na última compra do cliente.
- Estorno barrado com título recebido, agrupado, descontado, com boleto registrado ou em remessa. Ordem repetida (empresa e vencimento) pede confirmação.
- `RECEB_CHAMADACAP_ID` e `PLANO_CHAMADACAP_ID` (parâmetros da empresa) só sugerem o tipo de recebimento e o plano da ordem nova.
- "Ver títulos da ordem" abre Recebimentos com o campo `chamada_capital` do filtro avançado, que também acha o restante de uma baixa parcial (cópia do título, sem vínculo com a ordem).

Conferência com uma base de cliente (22/12/2026, só leitura): a única ordem existente, de 300 boxes e 367 cobranças, fecha com o valor da ordem; a diferença de arredondamento é de R$ 0,04. Não havia ordem definitiva do desktop para comparar título a título.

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
