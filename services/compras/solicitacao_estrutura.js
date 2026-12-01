const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Tabelas só da web da situação "Em compra" das solicitações de compra (scripts_banco/script_solicitacao_em_compra.sql):
 * solic_compra_vinculo (vínculo direto com o orçamento/pedido) e solic_compra_aviso (avisos já enviados pela rotina).
 * O cálculo da situação lê solic_compra_vinculo em toda listagem: numa base que ainda não recebeu o script, a API cria as
 * duas tabelas na primeira vez que precisa (o mesmo DDL do script, sem tocar nas tabelas do desktop). Os índices em
 * for_cota e pro_cota ficam só no script (são tabelas do desktop).
 */

const db = () => require('../../databases/sq_principal');
const P = () => bancoEmpresa.prefixo();

async function criar() {
	await db().query(`CREATE TABLE IF NOT EXISTS ${P()}_principal.solic_compra_vinculo (
		CODIGO INT(11) NOT NULL AUTO_INCREMENT,
		TIPO CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P = solic_compra (produto), S = solic_servico (serviço)',
		SOLICITACAO INT(11) NOT NULL COMMENT 'solic_compra.CODIGO ou solic_servico.CODIGO',
		ORCAMENTO INT(10) NOT NULL COMMENT 'cad_comp.CODIGO (orçamento ou pedido de compra)',
		SEQUENCIA INT(10) NOT NULL DEFAULT 0 COMMENT 'pro_comp/ser_comp.SEQUENCIA do item escolhido; 0 = pelo produto/serviço',
		ORIGEM CHAR(1) NOT NULL DEFAULT 'M' COMMENT 'M = vinculada à mão (Vincular a orçamento/pedido), N = Necessidade de compra',
		CRIADO_POR INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO',
		CRIADO_EM DATETIME DEFAULT NULL,
		PRIMARY KEY (CODIGO),
		UNIQUE KEY UNQ_SOLICITACAO (TIPO, SOLICITACAO),
		KEY IX_ORCAMENTO (ORCAMENTO)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: solicitação de compra ligada direto a um orçamento/pedido, sem cotação'`);
	await db().query(`CREATE TABLE IF NOT EXISTS ${P()}_principal.solic_compra_aviso (
		TIPO CHAR(1) NOT NULL COMMENT 'P = solic_compra, S = solic_servico',
		SOLICITACAO INT(11) NOT NULL,
		EVENTO CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A = atendida pela nota de entrada',
		NOTA VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Série-número da nota que atendeu',
		DATA_ATENDIMENTO DATE DEFAULT NULL,
		AVISADO CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = aviso enviado; N = registrada sem aviso (atendida antes da rotina)',
		CRIADO_EM DATETIME DEFAULT NULL,
		PRIMARY KEY (TIPO, SOLICITACAO, EVENTO)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: avisos de solicitação de compra já enviados (rotina periódica)'`);
}

// Uma vez por empresa; se falhar, tenta de novo na próxima chamada
const estado = bancoEmpresa.porEmpresa(() => ({ pronta: null }));
function garantir() {
	const e = estado();
	if (!e.pronta) {
		e.pronta = criar().catch((erro) => {
			e.pronta = null;
			console.error('[Solicitações de compra] Erro ao criar as tabelas do vínculo/aviso:', erro.message);
			throw erro;
		});
	}
	return e.pronta;
}

module.exports = { garantir };
