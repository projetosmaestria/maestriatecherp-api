# Promessas do cliente e tarefas dos títulos

"Promessas" (001.30) e "Adicionar Tarefa" (102.28 e 115.19) do menu de contexto do desktop, no SAX Web. Decisões aprovadas em 22/12/2026.

## Onde fica

- Promessas: `controllers/geral/cliente_promessas.js` (`/cliente/:id/promessas`); front `helpers/promessas_cliente.js`, usado em Clientes, Recebimentos e Cobranças.
- Tarefas: `services/financeiro/titulo_tarefas.js` (títulos visíveis e texto padrão) e as regras comuns das tarefas com dono em `controllers/crm/oportunidade_tarefas.js`; inclusão em lote em `POST /projeto_tarefa/titulos`; front `financial/titulos_tarefas.js`.
- Origem da tarefa em `projeto_tarefa.CRM_TIPO`: `O` oportunidade, `L` lead, `R` recebimento, `G` pagamento (`P` já é "projeto" nos filtros).

## Decisões: promessas

1. Janela "Promessas do cliente" no Mais ações de Recebimentos, Cobranças e Clientes.
2. Consultar, incluir e excluir nas três telas: 001.30, 001.31 e 001.32.
3. Data e descrição obrigatórias; a data não pode ser passada. Sem alteração: exclui e inclui de novo.
4. A janela mostra também, só para leitura, as promessas dos títulos do cliente (`hist_cob`), para quem tem 102.06 e só das empresas liberadas.
5. Recebimentos tem as colunas "Promessa do título" e "Promessa do cliente", o campo "Promessa do cliente" no filtro avançado e o filtro pronto "Promessa vencida".
6. A promessa que vale para o cliente é a de data maior.
7. Incluir e excluir ficam no histórico do cliente e no Log de usuário.

## Decisões: tarefas

8. É a mesma tarefa de Projetos e do CRM, também ligada a recebimento ou pagamento; aparece em Minhas tarefas com essas origens.
9. Criar, alterar e excluir pede 102.28 (Recebimentos) ou 115.19 (Pagamentos).
10. Quem vê o título vê as tarefas dele; responsável, auxiliares e quem criou sempre veem.
11. O responsável muda a situação e conclui mesmo sem 102.28 ou 115.19. No CRM a regra não mudou.
12. Com vários títulos marcados, uma tarefa por título, com o mesmo responsável, prazo e prioridade, até 100 por vez, tudo ou nada.
13. Título padrão "Recebimento" ou "Pagamento" e o documento; a descrição traz o histórico do título.
14. A prévia mostra as abertas, as atrasadas e a próxima; o formulário do título tem a seção "Tarefas".
15. Excluir título com tarefas avisa a quantidade e pede confirmação (409 `confirmar_tarefas`; `?tarefas=1` confirma). Baixar o título não conclui a tarefa.
16. O parâmetro `CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO` vale também para estas tarefas.
17. "Minhas tarefas" entra no menu do Financeiro.
18. As tarefas antigas do desktop (`crm_tarefa`) não aparecem no SAX Web, e as novas não aparecem no desktop.
19. Sem mudança de banco, sem script e sem permissão nova.

## Detalhes

- Em Recebimentos a confirmação das tarefas vem antes da do boleto registrado: a tela junta `tarefas=1` e `baixar_boleto=S`.
- `ct_pagar.HISTORICO` é binário: o desktop grava em latin1 e o SAX Web em UTF-8. `utils/texto_banco.js` lê os dois.
