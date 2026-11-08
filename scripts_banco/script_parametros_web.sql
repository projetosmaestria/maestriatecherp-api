-- ==============================================================================
-- Parâmetros do SAX Web que valem para todas as empresas (Parâmetros > Parâmetros do sistema)
-- Tabela: parametros_web (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Os parâmetros do desktop "para todas as empresas" ficam em principal.parametros (uma linha, uma coluna por
-- parâmetro) e os só do SAX Web "por empresa" em principal.empresa_parametros. Esta tabela guarda os só do SAX
-- Web "para todas as empresas", uma linha por parâmetro (chave/valor), para não criar colunas na tabela do
-- desktop. Catálogo: api/utils/parametros_catalogo.js (tabela: 'parametros_web'). Sem linha gravada vale o
-- padrão do catálogo; sem a tabela, a API também usa o padrão.
--
-- Primeiro parâmetro: tamanho_fonte_padrao (tamanho das letras de quem não escolheu o seu: pequeno, normal,
-- grande ou muito_grande).
--
-- Reexecutável. Tabela só do SAX Web: nenhum impacto no SAX desktop.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`parametros_web` (
  `CHAVE` varchar(60) NOT NULL COMMENT 'Nome do parâmetro (catálogo da API)',
  `VALOR` varchar(1000) DEFAULT NULL COMMENT 'Valor gravado (texto)',
  `ALTERADO_EM` datetime DEFAULT NULL COMMENT 'Última alteração',
  `ALTERADO_POR` int(11) DEFAULT NULL COMMENT 'Usuário (cad_vend.CODIGO) da última alteração',
  PRIMARY KEY (`CHAVE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Parâmetros do SAX Web para todas as empresas (chave/valor)';
