const Sequelize = require('sequelize');
const database = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');

/*
 * Imobiliária > Cadastros > Tipos de administração (principal.box_tipoadmin; SAX desktop: u_cadastroTipoAdmin.pas).
 * Cada empresa tem um tipo "Própria" (P) e um "Administrada" (A), com o que o aluguel e o repasse geram.
 * Os imóveis apontam para o tipo em boxes.LIG_ID_TIPOADMIN e box_subbox.LIG_ID_TIPOADMIN (0 = sem tipo).
 *
 * Colunas sem campo na tela (nem no desktop) ficam fora do model e nunca são alteradas pelo SAX Web; duas delas
 * são lidas por rotinas do desktop: ALU_GERAR_CONTAB_PROVISAO (lote contábil) e TAXA_GERAR_CONTAB_BAIXA_RECEB
 * (baixa do contas a receber da taxa).
 */
const sn = (field) => ({ type: Sequelize.STRING, allowNull: true, defaultValue: 'N', field });

const TipoAdministracao = database.define('box_tipoadmin', {
	codigo: {
		type: Sequelize.INTEGER,
		autoIncrement: true,
		allowNull: false,
		primaryKey: true,
		field: 'ID_TIPO',
		get: function () {
			return helper.verificarCodificarPk(this.getDataValue('codigo'));
		}
	},
	tipo: { type: Sequelize.STRING, allowNull: true, defaultValue: 'P', field: 'TIPOADM' },
	filial: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0, field: 'LIG_ID_FILIAL' },
	// DATA_CADASTRO e DATA_ALTERACAO ficam fora: o desktop grava '0000-00-00' para "nunca alterado", que o Sequelize
	// não lê; a listagem traz as datas como texto (AAAA-MM-DD) e a gravação é feita por SQL no serviço.
	aluguel_gerar_receber: sn('ALU_GERAR_CT_RECEB'),
	aluguel_contabilizar_recebimento: { ...sn('ALU_GERAR_CONTAB_BAIXA_RECEB'), allowNull: false },
	repasse_gerar: sn('REPASSE_GERAR_REPASSE'),
	repasse_contabilizar_pagamento: { ...sn('REPASSE_GERAR_CONTAB_BAIXA_PAGAR'), allowNull: false },
	taxa_contabilizar_repasse: { ...sn('TAXA_GERAR_CONTAB_BAIXA_PAGAR'), allowNull: false },
});

module.exports = TipoAdministracao;
