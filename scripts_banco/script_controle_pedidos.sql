-- Vendas > Controle de pedidos (SAX Web, 05/12/2026): revisão do banco da tela.
-- cad_orca.ID_PROJETO apontando para projeto que não existe em ${DB_PREFIX}_publico.projeto recebe NULL (a coluna já
-- aceita nulo; o desktop grava 0 para "sem projeto", e 0 fica como está). Nada é excluído.
-- Na engepad eram 7 pedidos (projetos 66, 129, 130, 134, 433 e 735). Os pedidos da empresa 3, que não existe em
-- empresas, ficam como estão (FILIAL é NOT NULL e usada em todo o desktop): a tela os esconde de quem não é supervisor.
-- Índices: os de cad_orca (FILIAL, CLIENTE, VENDEDOR, ID_PROJETO, DATA_CADASTRO), cad_nf (PEDIDO) e
-- codigo_rastreamento (COD_NF, COD_ORCAMENTO) já atendem a consulta; nenhum índice novo.

USE `${DB_PREFIX}_principal`;

UPDATE `${DB_PREFIX}_principal`.`cad_orca` o
   SET o.`ID_PROJETO` = NULL
 WHERE o.`ID_PROJETO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`projeto` p WHERE p.`ID_PROJETO` = o.`ID_PROJETO`);
