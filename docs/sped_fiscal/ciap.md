# CIAP e bloco G (etapa 4a)

Contábil e Escrita > SPED > **CIAP**: controle do crédito do ICMS do ativo imobilizado. Substitui a "Consulta CIAP" e a
movimentação do SAX desktop (`CONTABIL/u_consultaCiap.pas`). 22/12/2026, sem chamado: Refatoração.

**O CIAP deve ser controlado só pelo SAX Web.** O desktop usa as mesmas tabelas e não foi corrigido (decisão 11): o
índice dele divide a exportação pelas saídas tributadas e o crédito não vai para a apuração.

## Decisões (22/12/2026)

1. Tela única no padrão, com as parcelas na prévia e no cadastro.
2. Mesmas tabelas do desktop (`sped_efd.prod_ciap` e `mvto_ciap`); data vazia passa a `NULL`; índices e chave única por
   item da nota.
3. Bens incluídos pelo **espelho fiscal**, só notas de entrada; entram sem crédito.
4. 48 parcelas, com a diferença de centavos na última. Gerar de novo não mexe em parcela já usada em SPED.
5. Tipos: IM no mês da compra, SI nos seguintes, baixa (BA) no fim ou AT/PE/OT na saída do bem.
6. Índice = (saídas tributadas + exportação) ÷ total das saídas, sem devoluções, lido do espelho.
7. Crédito lançado sozinho no E111, com o código da UF no parâmetro da empresa `sped_ajuste_ciap`. O contador confirma.
8. A parcela só fica usada quando o SPED é marcado como transmitido.
9. Permissões 398 (bens) e 399 (parcelas) do desktop, sem código novo.
10. "CIAP parcelas do período" no Mais ações do Gerar SPED Fiscal.
11. Desktop sem correção, com o aviso de usar a web.
12. Registro 1601 fora do escopo (muda a decisão 4 de 12/12/2026 no `README.md`).

## Regras

- **Situação**: sem crédito, sem parcelas, apropriando, encerrado (a última parcela é de mês passado) ou baixado.
- **Saldo a apropriar**: total a creditar menos as parcelas usadas. Em bem baixado, só as parcelas que ficaram e ainda
  não foram entregues: o crédito das parcelas retiradas na baixa se perde.
- **Baixa**: retira as parcelas seguintes ainda não usadas; a parcela do próprio mês fica ou sai conforme a escolha na
  janela (a regra varia por UF). Venda ou transferência exige a nota de saída com o produto. Pode ser desfeita.
- Bem com parcela usada em SPED não é excluído nem muda empresa, produto, nota, entrada, valores e parcelas.
- Parcela gravada pelo desktop tem `ID_CIAP` 0 e é ligada pelo produto e pela nota (`LIGACAO`, `blocoG.js`).
- Para ativar o crédito, o bem precisa de centro de custo (0305/0600) e de plano financeiro com conta contábil (0300).

## Arquivo

`services/sped_fiscal/blocoG.js`: G110, G125, G130 e G140; 0300, 0305 e 0600 no bloco 0; E111 na apuração. A opção da
geração é `gerarCiap`; sem bens com crédito, nada sai. O G126 (parcelas fora do prazo) não é gerado.

## Pontos a confirmar com o contador

- Código do ajuste: PR020021 é o usado no Paraná. No RS, a citação encontrada do RS020101 é para crédito fora do prazo.
  Para SC não há código levantado. Sem o parâmetro, o arquivo é recusado quando há crédito no período.
- Saídas com ST já recolhida, diferidas, isentas e outras entram só no total do índice; há aviso, porque a UF pode
  tratar diferente.
- A última parcela, com os centavos, pode passar do limite que o validador calcula; a geração avisa.

## API

`/contabil_ciap` (`routes/contabil/ciap.js`): listagem, filtros e colunas, cadastro, `pendentes`/`sincronizar`,
`creditar`, `parcelas/gerar`, `parcelas/:id` (alterar, duplicar, excluir), `:id/baixa`, `periodo` e `indice`.

Post da wiki: `saxweb-ciap` (11282). Scripts na `versao_script_sax`: 4.4.7.4 (CIAP) e 4.4.7.5 (leiaute com o bloco G).

## Pendências

- Validar no PVA um arquivo com bloco G.
- O item 399 é incluído em `permissoes_item` pelo script, mas não está no `CONTABIL-TREEVIEW.TRV` do desktop: se o
  desktop regerar o catálogo, o item sai da árvore (as liberações dos usuários ficam) e o script precisa rodar de novo.
- Etapas seguintes: 4b ressarcimento de ST, 4c bloco K, 1400 e C191, 4d regras de SC e RS.
