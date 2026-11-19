# PPCP: Operações/Apontamentos e Apontamento direto — decisões (19/11/2026)

Telas: Operações/Apontamentos (desktop TFRM_ConsultaOperacao, web `ppcp/operations_panel`, permissão 400) e
Apontamento direto (desktop TFRM_CadastroOperacaoApontamento, web `ppcp/operation_appointment`).

Fontes do desktop: `PCP/forms_consulta/u_consultaoperacao.pas`, `PCP/forms_cadastro/u_cadastrooperacao.pas`,
`PCP/data_module/u_dm_operacao.pas`, `PCP/FuncoesPCP.pas`, `PCP/forms_relatorio/u_relOperacoes.pas`,
`_Shared/uImpressaoEtiquetasEntradasApontamentos.pas`.

## Decisões aprovadas

1. **Painel com duas visões**: "Lista" igual à consulta do desktop (grid com produção, produto, situação, cód. barras,
   operação, prioridade, previsto, realizado, produzido, perdido, recurso, célula + detalhe com apontamentos, entradas,
   paradas e observações) e "Kanban" no formato já desenvolvido na web. Gravação única: o painel e o apontamento em lote
   passam a gravar pelo mesmo modelo do desktop (`apontamento` + `apontamento_detalhe`/`_entrada`/`_parada`), com as
   situações do desktop (NAO INICIADA, EM ANDAMENTO, PAUSADA, FINALIZADO).
2. **Encerramento automático da OP** ao finalizar a última etapa continua na web, sempre pela rotina oficial
   (`encerrarProducaoCore`: estoque, custo, lotes, transação, auditoria), tratando `lotes_necessarios`.
3. **Perda** baixa o estoque dos componentes pela rotina única de estoque (`services/estoque/movimento.js`).
4. **Retalho** mantido; tabela `apon_retalho` criada por script; etiqueta sem o nome fixo "AMPLISIGN" (empresa da OP).
5. **Kanban** mantido como visão alternativa.
6. **Conta a pagar** do fornecedor externo pelo serviço financeiro, com a empresa (filial) da OP em vez da filial 1 fixa.
7. **Permissões do Apontamento direto**: 400.10 para iniciar/finalizar, 400.11 para apontamento manual, 400.09 para excluir.
8. **Ordem das operações**: travar agora o apontamento fora de ordem pelo parâmetro do desktop
   ("Operação ordenada no apontamento"; conferir o campo em `_Shared/Parametros.pas`).
9. **Relatórios**: fazer os 4 relatórios do desktop (Operações, Produção final, Produção externa pendente, Produção
   externa com dados financeiros) com os filtros de `u_relOperacoes`.
10. **Etapas**: 1) API (gravação única, encerramento, perda, retalho, conta a pagar, ordem, auditoria/usuário, revisão do
    banco e script); 2) tela Operações/Apontamentos; 3) Apontamento direto, relatórios restantes e posts da wiki.

Restrições: manter o contrato de `/apontamento/*` usado pelo aplicativo (`saxweb-aplicativo/lib/screens/ppcp/apontamento`);
a Previsão de carregamento lê `apontamento.SITUACAO` da etapa CARREGAMENTO.

## Decisões da etapa 3 (19/11/2026)

1. **Produção externa pendente**: mantida como o nome diz (entrada no fornecedor com produzido + perdido menor que a
   quantidade enviada), já que o `.fr3` do desktop é cópia do de Produção final.
2. **Relatórios grandes**: seguem o padrão de arquivo pesado em segundo plano (notificação "P", processamento sem
   esperar, sino avisa quando pronto), em vez de cortar o PDF em 1.000 linhas.
3. **Histórico do Apontamento direto**: completo agora, juntando as tabelas do apontamento (operação, entradas,
   apontamentos, paradas) na seção da tela.
4. **Posts da wiki** das duas telas e depois commit e envio.
