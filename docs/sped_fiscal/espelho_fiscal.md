# Espelho fiscal no SAX Web (etapa 1 da migração do SPED Fiscal)

Levantamento e decisões aprovadas em 12/12/2026 (sem chamado: refatoração, migração do Gerar SPED Fiscal para o SAX Web).
A etapa 0 (desktop pronto para o leiaute 021 de 2027) está em `docs/sped_fiscal/README.md` do ramo `tarefa/sped-fiscal-2027`.

## Como o desktop faz hoje

| Tela / rotina | Permissão | O que faz | Problemas achados |
|---|---|---|---|
| Sincronizar notas (`SincronizarNotas`) | 381.01 Acessar, 381.02 Gerar entradas c/ ST | Copia as notas do período do faturamento (`cad_nf`, `mvto_produtos`, `mvto_tributos`, `mvto_servicos`, `cad_cte`, `cte_composicao_servico`) para as tabelas `_espelho`; gera a recuperação de ST e, opcional, o CIAP | Notas novas por `NOT EXISTS`, mas os itens são reinseridos para todas as notas do período (duplicação); exceções engolidas; mensagem de sucesso invertida; a contagem usa filtro diferente da cópia |
| Auditar notas (`AuditarNotas`) | 382.01 Acessar, 382.02 Excluir período | Consulta, edita chave/transação das entradas, marca créditos por item e exclui nota ou período | Não audita nada; exclusão sem transação nem log; laço infinito em `TotalizarProdutos`; `LeftStr(...,2)` trunca a transação |
| Alterar tributos do espelho (`uAltTributosEspelho`) | 033.35 | Edita os tributos de uma nota no espelho | Zera `BASE_IPI`, `VALOR_MVA`, `JUST_IPI_1..3`, `CSLL_DEST` (e base/valor do ICMS com CST 51); sem transação; com NF-e autorizada não atualiza `mvto_tributos_espelho` |
| Atualizar espelho (menu) | 715 | `gerarTabelasEspelho` (Funcoes.pas): `DROP` e recria as tabelas espelho | Apaga o espelho inteiro |
| `RecalcularNotas` | — | Código morto (não compilado) | — |

O SPED (e as apurações) leem **só** o espelho.

## Banco (engepad, 12/12/2026)

- Tabelas espelho sem chave primária nem índices (só `IX_CAD_NF_ESPELHO_TRANSACAO`); mesmas colunas das originais.
- 1.822 notas (jul–set/2026). Itens duplicados em 8 notas de agosto: produtos 2.688 linhas para 2.677 `CODIGO`, tributos 3.319 para 3.306, serviços 592 para 590.
- 29 notas do período fora do espelho (emitidas/autorizadas depois da sincronização); 1 nota do espelho apagada do faturamento; 5 com ICMS ou data diferentes.
- Não há espelho de IBS/CBS.

## Decisões aprovadas (12/12/2026)

1. Tela única **Espelho fiscal** (Contábil > Escrita fiscal): listagem no padrão + faixa de situação do mês (sincronizado, pendentes, alteradas).
2. Sincronizar o período sem duplicar: só as notas novas, numa transação, com o mesmo filtro na contagem e na cópia.
3. Notas pendentes (fora do espelho): listar e incluir.
4. Diferenças com o faturamento (alteradas ou apagadas): "Atualizar do faturamento" com confirmação e log.
5. Script de banco: chave primária `CODIGO` e índices (`CHAVE_MVTO`, data) nas tabelas espelho, removendo os duplicados (fica uma linha por `CODIGO`). Nota apagada do faturamento não é removida do espelho (aparece em Diferenças).
6. Auditoria nova: total × itens, situação × faturamento, chave inválida, CFOP × entrada/saída, CST × regime, nota sem itens.
7. Corrigir nota: chave e transação (só entradas), data de entrada, e nos itens CFOP, CST, bases, alíquotas, valores e créditos. Totais recalculados na API, sem zerar nada.
8. NF-e própria autorizada: valores bloqueados; só PIS/COFINS e créditos editáveis.
9. Recalcular pelo serviço único de tributação (`services/fiscal/tributacao/nota.js`, com as tabelas `_espelho`), mostrando atual × recalculado; não vale para as notas próprias autorizadas.
10. Excluir nota/período em transação, com a recuperação de ST e o CT-e do espelho; aviso se o período já tem SPED gerado (`cad_sped`).
11. IBS/CBS sem espelho por agora.
12. CIAP fica para a etapa 4; a recuperação de ST entra na sincronização.
13. Permissões: 381.01, 381.02, 382.01, 382.02, 033.35 + novas 382.03 Excluir nota, 382.04 Recalcular, 382.05 Atualizar do faturamento (script em `permissoes_funcoes`, `PERMISSOES.xml`/TRV do desktop e `permissoes_grupos()` no front).
14. Log campo a campo (`utils/auditoria.js`), histórico na tela, `UserLog::CADASTROS` e filiais liberadas ao usuário.
15. Livro fiscal com a opção espelho/notas (padrão espelho) e Apuração do ICMS no espelho, com aviso "período não sincronizado" (ramos encadeados a `tarefa/livro-fiscal` e `tarefa/apuracao-icms-ncm`).
16. Desktop: as três telas não são corrigidas; depois da liberação web, os menus 381/382/033.35 passam a avisar que a rotina está no SAX Web. A 715 deixa de fazer `DROP` (só acrescenta as colunas que faltam).
