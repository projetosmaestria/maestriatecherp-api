-- Livro fiscal no SAX Web (12/12/2026): tira do catálogo de permissões o item morto "097 - Transferência entre Planos de
-- Contas", que repetia o código 097 (o certo é "097 - Registros de saídas", em Contábil e Escrita > Escrita Fiscal >
-- Livro Fiscal). O item não tinha tela no desktop (mmTransferirPlano sem OnClick no uMenuSax) e ficou nos
-- *-TREEVIEW.TRV de Vendas, Contábil e Shopping; com ele, a tela de permissões mostrava dois "097" e marcar um marcava o
-- outro (as liberações ficam em permissoes.OPCOES pelo código).
-- Também some o grupo "Utilitários" que só tinha esse item (no Contábil e Escrita); o de Vendas tem outros itens e fica.
-- Nada muda nas liberações dos usuários (097.01 continua valendo para Registros de saídas).
-- Reexecutável. Desktop: os TRV do newsax foram ajustados no mesmo ramo (tarefa/livro-fiscal); um desktop antigo que
-- regerar o catálogo pelos arquivos recria a linha, e basta rodar o script de novo.

USE ${DB_PREFIX}_principal;

-- Grupo cujo único filho é o item morto
DELETE G FROM ${DB_PREFIX}_principal.permissoes_item G
	JOIN ${DB_PREFIX}_principal.permissoes_item I ON I.ITEM_PAI_ID = G.id AND I.opcao = '097' AND I.nome LIKE '%Transfer%ncia entre Planos%'
	LEFT JOIN ${DB_PREFIX}_principal.permissoes_item F ON F.ITEM_PAI_ID = G.id AND F.id <> I.id
WHERE G.opcao IS NULL AND F.id IS NULL;

DELETE FROM ${DB_PREFIX}_principal.permissoes_item WHERE opcao = '097' AND nome LIKE '%Transfer%ncia entre Planos%';
