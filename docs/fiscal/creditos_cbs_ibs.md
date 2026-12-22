# Créditos de CBS/IBS

Tela Contábil e Escrita > Relatórios gerenciais > **Créditos de CBS/IBS** (permissão 1052). Compara o IBS e a CBS destacados no
XML das compras com o crédito que a Receita (CBS) e o Comitê Gestor (IBS) informam. Só créditos: o saldo a pagar depende dos
débitos e ficou fora desta entrega. Código em `services/fiscal/credito_ibscbs/`.

Fontes lidas em 17/12/2026. Confira de novo antes de mudar uma regra.

## Base legal

| Regra | Fonte |
|---|---|
| O crédito é o tributo destacado no documento e extinto (pago, compensado...), e não um percentual da compra. CBS não abate IBS, nem o contrário | Decreto 12.955/2026, art. 47; Resolução CGIBS 6/2026 |
| Sem crédito: uso ou consumo pessoal; operação imune, isenta, com alíquota zero, diferimento ou suspensão | Decreto 12.955/2026, arts. 47 e 50 |
| Fornecedor do Simples: crédito no valor devido dentro do regime | Decreto 12.955/2026, art. 49 |
| A apuração oficial é a assistida, pré-preenchida pelo fisco | Decreto 12.955/2026, art. 46 |
| Dispensa da extinção quando não há split payment nem recolhimento pelo adquirente | LC 214/2025, art. 48 |

**Em aberto:** não foi achado ato oficial que diga se o art. 48 vale em janeiro de 2027. Por isso há o parâmetro da empresa
`credito_ibscbs_exigir_extincao` (padrão `S`): com `N`, o crédito ainda não apropriado aparece como "A apropriar", e não como
"Aguardando o fornecedor". O parâmetro muda só o nome da situação, nunca os valores.

## Decisões (aprovadas em 17/12/2026)

1. Fica ao lado da Apuração do PIS/PASEP e da COFINS.
2. Permissão 1052: .01 Consultar, .02 Buscar na Receita, .03 Importar arquivo, .04 Marcar sem direito, .05 Relatórios, .06 Configurar credencial.
3. A base é o XML do fornecedor. Nota sem XML aparece como "Sem XML", sem valor estimado.
4. Valor do SAX diferente do XML só gera aviso. A tela não corrige a nota.
5. Só o "apropriado" é crédito garantido.
6. Sem direito: automático (classificação do item e produto de uso pessoal) ou marcado pelo usuário, com motivo e log.
7. Exigir o pagamento pelo fornecedor: parâmetro da empresa, ligado.
8. O fisco responde pela raiz do CNPJ. O usuário vê só as notas das filiais liberadas; documento que não está no SAX só aparece para quem tem todas.
9. Saldo a pagar fora da primeira entrega.
10. Testes só contra o simulador (`demo/receita_cbs_simulada.js`).
11. Cada empresa gera a própria credencial no portal. A busca diária começa desligada.

## Cálculo

`esperado = destacado no XML + crédito presumido − itens sem direito − estornos` (nunca menor que zero).

Revisado em 20/12/2026 com os XSDs oficiais da NF-e da reforma (`leiauteNFe_v4.00.xsd` e `DFeTiposBasicos_v1.00.xsd`, guardados
no SysNF em `schemas/NFe`) e com a NT 2025.002 (v1.50 a v1.52).

- **Destacado:** total `IBSCBSTot` da nota; sem ele, a soma dos itens. Valor monofásico não entra. Pela NT 2025.002, `vIBSUF`,
  `vIBSMun` e `vCBS` já vêm sem o diferimento (`vDif`) e sem a devolução de tributos (`vDevTrib`). Os valores dos grupos
  `gTransfCred` (CST 800, transferência de crédito) e `gAjusteCompet` (CST 811, ajuste de competência) ficam fora do `gIBSCBS` e do
  `IBSCBSTot` e são somados à parte (o IBS desses grupos não é dividido entre estado e município: vai todo no estadual).
- **Crédito presumido:** `gCredPresOper` (`gCBSCredPres`/`gIBSCredPres`, `vCredPres`) e `gCredPresIBSZFM` dos itens. Pelo XSD é de
  quem emitiu a nota, então só conta na compra que a própria empresa emitiu (ex.: entrada de produtor rural). O de condição
  suspensiva (`vCredPresCondSus`) não conta. Fica em `PRESUMIDO_CBS`/`PRESUMIDO_IBS` (`script_creditos_ibscbs_presumido.sql`;
  sem o script, o presumido não entra e a tela funciona como antes).
- **Sem direito:** itens com CST 400, 410 ou 550 e itens de produto marcado como uso e consumo pessoal. O diferimento (CST 510 e
  515) não tira o item: a parte diferida já está fora do valor, e a parte não diferida é devida e dá crédito.
- **Estorno:** devolução de compra (finNFe 4), nota de débito própria que tira crédito (`tpNFDebito` 01 transferência para
  cooperativa, 02 anulação de crédito por saídas imunes ou isentas, 05 transferência na sucessão, 07 perda em estoque) e nota de
  crédito do fornecedor (finNFe 5, exceto `tpNFCredito` 02 e 05). Só abate quando cita uma única nota; citando nenhuma ou várias, a
  tela avisa e não escolhe por conta própria.
- **Nota de crédito própria** com `tpNFCredito` 02 (crédito presumido do IBS na ZFM) ou 05 (crédito recebido na sucessão) é crédito
  da empresa. As demais notas de débito e de crédito próprias mexem só no débito e ficam fora.
- **Notas lidas antes da revisão:** com `PRESUMIDO_CBS` nulo, a API lê o XML de novo uma vez (classificação e valores novos), sem
  mexer no que o usuário marcou como sem direito.
- **Nota que só o fisco tem:** o esperado é o valor que ele informou.

| Situação | Quando |
|---|---|
| Confere | Fisco e XML iguais (tolerância de R$ 0,05), sem nada a apropriar |
| Aguardando o fornecedor / A apropriar | Valor confere, mas parte ainda não foi apropriada |
| Valor diferente | O apurado pelo fisco não bate com o esperado |
| Falta na Receita | A nota está num período já consultado e o fisco não a informou |
| Nota não lançada no SAX | O fisco informou e a nota não existe no SAX |
| Ainda não consultado | Nenhuma busca cobre a data da nota |
| Sem XML / Sem crédito / Nota cancelada | — |

A Receita não sabe que um produto é de uso pessoal. A diferença igual a essa parte não é tratada como divergência.

## API da Receita (CBS)

Documentação: https://docs.receitafederal.gov.br/apuracao-cbs

- Token OAuth2 (`client_credentials`) de 1 hora; solicitação, situação e download por tíquete. A URL assinada é baixada sem o token.
- **4 solicitações por dia** por CNPJ. Tentativa recusada também conta.
- **Cada busca traz só o que mudou desde a anterior, no máximo os últimos 8 dias.** Sem busca nos últimos 3 meses, começa no dia 1º do mês.
  O período coberto fica em `credito_ibscbs_consulta.COBRE_DE/COBRE_ATE` e separa "Falta na Receita" de "Ainda não consultado".
- ClientId e ClientSecret ficam cifrados (AES-256-GCM, `DFE_CHAVE_CRIPTOGRAFIA`). Segredo, token e URL assinada não entram em log, banco ou resposta.
- Trocar o ambiente apaga os créditos da CBS recebidos do ambiente anterior.

## Arquivo do IBS

Extrato da conta corrente fiscal (MOC do Comitê Gestor, v1.10), `.json` ou `.zip`, baixado do portal. Cada linha é definitiva e a posição é a
soma das linhas, então importar de novo não duplica. Só entram operações em que a empresa é a adquirente. A API do IBS só existia em homologação,
sem data de produção.

## Servidor

| Variável | Para quê |
|---|---|
| `CBS_LIBERADO=S` | Libera a chamada à Receita. Sem ela só o simulador local responde |
| `CBS_AGENDADO=S` | Liga a busca diária (05:40) e a conferência a cada 5 minutos, em um servidor só |
| `DFE_CHAVE_CRIPTOGRAFIA` | Chave das credenciais (a mesma dos certificados dos documentos recebidos) |
| `CBS_URL_API` | Só para o simulador |
| `RECEITA_CBS_MODO` | Só no simulador (`demo/receita_cbs_simulada.js`): situações separadas por vírgula, como `credencial_recusada[:<início do ClientId>]` (token 401), `token_fora` (token 503: o "Testar credencial" dá Sem resposta), `falha:<api>[:<raiz>]` e `campo_desconhecido[:<api>]` |

## Limites conhecidos

- NFS-e e contas de energia e comunicação não são lidas: aparecem como "Sem XML". O SysNF já baixa do Ambiente Nacional as NFS-e
  em que a empresa é tomadora, com o XML completo (IBS e CBS no `IBSCBS/totCIBS`; lá o `vIBSUF` vem **antes** do diferimento, que
  fica em `vDifUF`, ao contrário da NF-e): etapa seguinte, no backlog.
- Notas de débito próprias só são lidas quando o SAX as tem como entrada ou como saída ao fornecedor (o SAX ainda não emite nota
  de débito da reforma).
- A primeira busca não traz meses anteriores, e mais de 8 dias entre buscas deixa lacuna. A tela avisa.
- A API real ainda não foi testada: faltava a credencial de um cliente.
