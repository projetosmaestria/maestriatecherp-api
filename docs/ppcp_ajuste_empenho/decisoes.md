# Ajustes de empenho (PPCP) — decisões aprovadas em 19/11/2026

Levantamento: `levantamento.md` (desktop `PCP/AjustesEmpenho.pas`). Aprovadas as 21 decisões com a opção recomendada:

1. Tela de operação por OP em `ppcp/production_orders/:id/empenho`, aberta pelo menu (busca de OP), pelo Mais ações da OP
   e por botão na janela Encerrar; sem listagem própria.
2. Padrão de formulário (cards, perdas em seção recolhível, histórico, barra de ações).
3. Salvar não movimenta estoque (como o desktop); só avisa quando passa do disponível no setor.
4. Perdido não fica menor que o já baixado no apontamento.
5. OP encerrada abre só para leitura (**pergunta A: sim, abre para consulta**).
6. Incluir, trocar e excluir componente por item, com custo médio atual e setor obrigatório; com baixa → 409.
7. Ajuste gravado vira trava: alterar a OP não apaga mais o empenho ajustado.
8. Lotes pelo componente compartilhado, gravados em `lotes_series_empenho` (o encerramento já os usa).
   **Pergunta B: os clientes não usam a separação de estoque da OP (424.05)** — os lotes são os com saldo no setor do
   componente, sem limitar aos separados. Desde 22/12/2026 os separados são a primeira sugestão e os
   separados para outras ordens não contam (`docs/ppcp_op/separacao_estoque.md`).
9. "Lote obrigatório" exige de fato os lotes do componente que controla lote; corrigir a explicação no catálogo.
10. "Utilizado obrigatório" vira aviso no ajuste e bloqueio no encerramento.
11. Custo do acabado por utilizado + perdido na web (o desktop continua com previsto + perdido).
12. Perdas só registradas agora; entrada do produto destino no estoque fica para depois.
13. `apon_perda` alinhada ao desktop (PRODUTO_ORIGINAL = componente, PRODUTO_PERDA = destino): corrigir o apontamento e
    acertar por script as linhas gravadas pela web.
14. "Substituir componente" do painel passa pelo serviço do ajuste.
15. Permissão nova 1038 – Ajuste de empenho: 01 Consultar, 02 Gravar, 03 Incluir/trocar/excluir componente,
    04 Registrar perdas, 05 Relatórios (também no PERMISSOES.xml e no PPCP-TREEVIEW.TRV do desktop).
16. Visibilidade pelas empresas e setores do usuário, como no encerramento.
17. Auditoria por componente, histórico na tela e `UserLog::CADASTROS`.
18. Relatório PDF simples do empenho da OP.
19. Celular a partir de 390 px; aplicativo fora.
20. Script: índice em `lotes_series_empenho`, permissão 1038, acerto de `apon_perda` e remoção das 24 linhas repetidas
    da OP 26 (aprovada); sem chave primária/estrangeira; órfãos não mexidos.
21. Post da wiki da tela nova e revisão do post de Ordens de produção.

Junto (aprovado): a entrada no apontamento respeita a trava de ordem e não muda a situação de operação pausada
(`services/ppcp/apontamento.js`, `criarEntrada`).

Etapas: 1) API + script + permissão no desktop; 2) tela; 3) correções relacionadas; 4) relatório, demo, wiki, artefato.
