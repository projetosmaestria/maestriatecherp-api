# Editora: contratos, direitos autorais, relatórios e parâmetros gerais

Migração de sete itens do menu Editora do SAX desktop para o SAX Web, em 22/12/2026.

| Tela web | Desktop | Permissão | API |
|---|---|---|---|
| `editora/contracts` | `EDITORA/untPlanoContrato` | 017 e 019 | `/editora/contratos` |
| `editora/copyright_calculations` | `ufrmApuracaoDireitosAutorais` | 475 | `/editora/apuracao_direitos` |
| `editora/copyright_commissions` | `ufrmComissaoDireitosAutorais` | 476 | `/editora/comissao_direitos` |
| `editora/contract_reports` | `u_relatorioContratos` | 017.08 | `/editora/relatorio_contratos` |
| `editora/contract_export` | `uFrmExportarContratosAssinaturas` | 017.64 | `/editora/exportar_contratos` |
| `editora/financial_overview` | `u_relatorioPanoramaContratos` | 017.08 | `/editora/panorama_contratos` |
| `editora/parameters` | `u_cadastroparametroEditora` | 460 | `/editora/parametros` |

Sem mudança de estrutura no banco e sem script.

## Contrato

Contrato da Editora é o `cad_orca` com `TIPO = '4'` que tem item de edição (`editora_edicao`: o código da edição é o do
produto). Quem não tem a 019.26 vê só os contratos em que é o vendedor.

| Ação | Permissão | Onde |
|---|---|---|
| Autorizar pedido de faturamento | 017.11 | `POST /editora/contratos/:id/autorizar` |
| Faturar pedido autorizado | 019.16 | `GET/POST /editora/contratos/:id/faturar` |
| Enviar e reenviar edição | 019.16 | `GET/POST /editora/contratos/:id/edicao/:sequencia/{enviar,reenviar}` |
| Inserir ou trocar edições | 017.63 | `GET/PUT /editora/contratos/:id/edicoes/:periodico` |
| Status, estorno, cancelamento, exclusão, impressão, observações | 017.56, 019.06, 019.25, 017.07, 017.08/019.07, 017.49, 017.20 | rotas de `/pedidos_venda` |
| Boleto, e-mail, duplicata, recibo | 113.01, 033.20 | ações de Financeiro > Cobrança |

O faturamento usa `services/vendas/faturar_pedido` com ganchos (`aceitaContrato`, `situacoes`, `aoCarregar`): mesma
nota, mesmos títulos e mesma conferência do pedido. No envio de uma edição, o frete e o seguro entram na proporção do
valor dela. O reenvio não consome o saldo do contrato, exige transação marcada para reenvio e guarda o motivo na
observação da nota. Excluir ou cancelar a nota volta a situação do contrato; se ainda há edição enviada, ele fica
faturado em parte.

O fim da vigência na lista é o lançamento da última edição (como a grade do desktop); no relatório é a data digitada no
contrato, a mesma do filtro.

## Direitos autorais

- **Apuração**: uma linha por título, produto e autor das notas de saída do período. Base = valor do produto na nota,
  menos o que o cadastro do produto manda descontar (desconto, ICMS e comissão do vendedor), dividida pelas parcelas. Uma nota já apurada não entra de novo.
- **Comissão**: soma os itens apurados sem comissão, desconta despesas do projeto e retém IRRF 1,5%, PIS 0,65%, COFINS 3%
  e CSLL 1% (fixos no código, como no desktop, para qualquer autor). Percentuais diferentes do mesmo autor e produto viram comissões separadas.
- **Lote**: finalizar gera um título a pagar por comissão (na empresa do lote); estornar exclui os títulos em aberto.
  Título pago ou agrupado impede (409). A gravação confere o total calculado na tela (409 se mudou).

## Diferenças do desktop

1. Base de cálculo igual em todos os caminhos (o desktop tinha duas contas); várias linhas do mesmo produto somam.
2. Filtro de produto apura só aquele produto; refazer mantém a empresa da apuração.
3. Título da comissão na empresa do lote (o desktop gravava sempre na 1).
4. Relatório de itens com o percentual real e modelo analítico de contratos com conteúdo (no desktop saía vazio).
5. Exportação só com contratos TIPO 4 das empresas liberadas ao usuário e sem notas canceladas.
6. Panorama com as consultas de faturado e recebido corrigidas (estavam trocadas em um dos grupos).
7. Troca de edições só dentro do mesmo periódico, sem tirar edição enviada.
8. Contrato faturado em parte pode ser faturado de novo.

## Fora do escopo

- Impressão matricial do contrato (017.50): texto para impressora matricial; o PDF substitui.
- Divisão do contrato em vários faturamentos (`MULTI_FATURAMENTO`) e gravação de `dados_exportacao`.
- Lotes de envio (064), Edições (009), Planos (405), Condição de parcelamento (406): continuam no desktop. São eles, o
  cadastro de contrato e o recebimento do desktop que aplicam os status dos Parâmetros gerais.

## Testes

`test/editora/contratos_direitos.test.js` e `test/vendas/faturar_pedido_editora.test.js`. Base de demonstração:
`demo/dados/editora_contratos.js`.
