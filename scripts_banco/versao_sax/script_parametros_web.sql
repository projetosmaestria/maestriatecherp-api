/*** SAX WEB: script_parametros_web.sql ***/

/***CRIANDO A TABELA PARAMETROS_WEB (PARAMETROS DO SAX WEB PARA TODAS AS EMPRESAS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`parametros_web` (`CHAVE` varchar(60) NOT NULL COMMENT 'Nome do parametro (catalogo da API)', `VALOR` varchar(1000) DEFAULT NULL COMMENT 'Valor gravado (texto)', `ALTERADO_EM` datetime DEFAULT NULL COMMENT 'Ultima alteracao', `ALTERADO_POR` int(11) DEFAULT NULL COMMENT 'Usuario (cad_vend.CODIGO) da ultima alteracao', PRIMARY KEY (`CHAVE`)) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Parametros do SAX Web para todas as empresas (chave/valor)';
