# Alteração dinâmica dos recebimentos — decisões aprovadas em 19/11/2026

Levantamento: `levantamento.md` (desktop `FINANCEIRO/AlteraTipoRecPag.pas`, Tag 2, permissão 153.01). Aprovadas as 20
decisões com a opção recomendada:

1. Ação "Alterar (n)" na listagem de Contas a receber (marcados ou todos os filtrados) + item "Alteração dinâmica" no
   menu Financeiro que abre a listagem com o painel.
2. Permissão 153.01 do desktop (sem código novo na faixa 1000+); corrigir os nomes trocados de 152/153 no
   `PERMISSOES.xml` e em `permissoes_funcoes` (só o nome).
3. 153.01 + as mesmas travas da edição para títulos de NF (141.03/.04/.05), sem exigir 102.03.
4. Campos: os 6 do desktop (tipo de recebimento, vendedor, centro de custo, plano financeiro, projeto/atividade,
   vencimento em dias/meses) + vencimento em data fixa + limpar centro de custo e projeto (barrado quando a empresa exige
   centro de custo).
5. Acréscimo não é alterado (o desktop zera por defeito).
6. Só títulos em aberto, das filiais liberadas e visíveis pela regra da tela; agrupados, de repasse e baixados aparecem
   como ignorados na prévia; situação conferida de novo na gravação.
7. **Pergunta A — sim**: a rotina é usada para trocar o vendedor da carteira em títulos de NF → função nova **153.02
   "Alterar vendedor de títulos de nota fiscal"** (sem ela, o vendedor de título de NF fica fixo, como na edição);
   a comissão acompanha o vendedor novo (a comissão gerada na baixa usa o vendedor do título).
8. Título enviado ao banco (bloqueto/remessa/boleto por API): tipo e vencimento não mudam; os demais campos mudam.
9. Título descontado: tipo, plano e vendedor travados, como na edição.
10. Cartório, caução, protesto e contrato: sem trava extra, com selo na prévia.
11. Título com rateio: plano, centro de custo e projeto ignorados, com aviso para ajustar pelo Ratear.
12. Vencimento: dias, meses ou data fixa; sem vencimento é ignorado; aviso antes de hoje; bloqueio antes do lançamento.
13. Validação: tipo ativo, plano operacional e ativo, centro de custo e vendedor ativos, atividade do mesmo projeto,
    projeto só com o módulo Projeto; 422 com a lista.
14. Prévia obrigatória "de → para", transação tudo ou nada, limite de 500, marcados ou todos os filtrados.
15. Auditoria por título + resumo no log do desktop.
16. Nenhum parâmetro novo no catálogo.
17. Órfãos não são alterados; a prévia mostra o código como "não encontrado".
18. Contas a pagar (152) fica para outra tarefa.
19. Filtros, colunas e exportação da listagem atual.
20. Celular: painel em tela cheia, prévia em cartões.

Pergunta B (algum cliente usa a rotina hoje?): não se sabe; a engepad não tem registro de uso.
