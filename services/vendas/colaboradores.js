const Sequelize = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const Op = Sequelize.Op;
const helper = require('../../utils/helper.util');
const Colaborador = require('../../models/vendas/colaborador');
const Permissoes = require('../../models/vendas/permissoes')
const Setor = require('../../models/compra/setor');
const SetorVendedor = require('../../models/compra/setores_vendedor');
const TipoPedido = require('../../models/vendas/tipo_pedido');
const CentroCusto = require('../../models/financeiro/centro_custo');

module.exports.list = async function(params) {
	var where = [];
	where = helper.tratarBuscaTextoOuCodigo(params.texto, ['codigo', 'nome', 'apelido', 'telefone', 'celular', 'cpf', 'rg'], where);

	// Filtro especial para exibir apenas vendedores (tipo = 'V') ou colaboradores com faturamento vinculado (cad_nf / vend_nf)
	if (params.vendedor_ou_faturamento === 'S' || params.tipo_vendedor_ou_faturamento === 'S') {
		const prefix = bancoEmpresa.prefixo() || 'homologacao';
		const principalDb = `${prefix}_principal`;

		let dataFiltroSql = '';
		if (params.data_inicial_faturamento && params.data_final_faturamento) {
			const dtIni = String(params.data_inicial_faturamento).trim().substring(0, 10);
			const dtFim = String(params.data_final_faturamento).trim().substring(0, 10);
			dataFiltroSql = ` AND cnf.DATA_SAIDA_ENTRADA >= '${dtIni}' AND cnf.DATA_SAIDA_ENTRADA <= '${dtFim}'`;
		} else if (params.mes && params.ano) {
			const mesStr = String(params.mes).padStart(2, '0');
			const anoStr = String(params.ano);
			const dtIni = `${anoStr}-${mesStr}-01`;
			const ultDia = new Date(parseInt(anoStr, 10), parseInt(mesStr, 10), 0).getDate();
			const dtFim = `${anoStr}-${mesStr}-${String(ultDia).padStart(2, '0')}`;
			dataFiltroSql = ` AND cnf.DATA_SAIDA_ENTRADA >= '${dtIni}' AND cnf.DATA_SAIDA_ENTRADA <= '${dtFim}'`;
		}

		let deptoFiltroSql = '';
		let cadVendDeptoSql = '';
		if (typeof params.departamento_id !== 'undefined' && params.departamento_id != '') {
			const deptoId = parseInt(params.departamento_id, 10);
			if (!isNaN(deptoId) && deptoId > 0) {
				deptoFiltroSql = ` AND cnf.DEPART = ${deptoId}`;
				cadVendDeptoSql = ` AND (\`cad_vend\`.\`DEPARTAMENTO_ID\` = ${deptoId} OR \`cad_vend\`.\`DEPART\` = ${deptoId})`;
			}
		}

		let filialFiltroSql = '';
		if (typeof params.filial !== 'undefined' && params.filial != '') {
			const filialId = parseInt(params.filial, 10);
			if (!isNaN(filialId) && filialId > 0) {
				filialFiltroSql = ` AND cnf.FILIAL = ${filialId}`;
			}
		}

		let sqlCondicao = '';
		if (dataFiltroSql) {
			// Se o período foi especificado: tipo = 'V' traz todos (mesmo sem faturamento); outros tipos só se tiver faturamento no período
			sqlCondicao = `(
				\`cad_vend\`.\`ATIVO\` = 'S'
				AND (
					(\`cad_vend\`.\`TIPO\` = 'V'${cadVendDeptoSql})
					OR \`cad_vend\`.\`CODIGO\` IN (
						SELECT DISTINCT cnf.VEND1 
						FROM ${principalDb}.cad_nf cnf 
						INNER JOIN ${principalDb}.transacoes ct ON ct.CODIGO = cnf.TRANSACAO AND ct.GERAR_BI = 'S'
						WHERE cnf.VEND1 IS NOT NULL AND cnf.VEND1 != 0 
						  AND cnf.CLI_FOR = 'C' 
						  AND cnf.TOTAL_NF > 0${dataFiltroSql}${deptoFiltroSql}${filialFiltroSql}
					)
					OR \`cad_vend\`.\`CODIGO\` IN (
						SELECT DISTINCT vnf.VENDEDOR 
						FROM ${principalDb}.vend_nf vnf 
						INNER JOIN ${principalDb}.cad_nf cnf ON cnf.CODIGO = vnf.COD_NF 
						INNER JOIN ${principalDb}.transacoes ct ON ct.CODIGO = cnf.TRANSACAO AND ct.GERAR_BI = 'S'
						WHERE vnf.VENDEDOR IS NOT NULL AND vnf.VENDEDOR != 0 
						  AND cnf.CLI_FOR = 'C' 
						  AND cnf.TOTAL_NF > 0${dataFiltroSql}${deptoFiltroSql}${filialFiltroSql}
					)
				)
			)`;
		} else {
			// Sem período especificado: tipo = 'V' traz todos (mesmo sem faturamento); outros tipos só se tiver faturamento histórico
			sqlCondicao = `(
				\`cad_vend\`.\`ATIVO\` = 'S'
				AND (
					(\`cad_vend\`.\`TIPO\` = 'V'${cadVendDeptoSql})
					OR \`cad_vend\`.\`CODIGO\` IN (
						SELECT DISTINCT cnf.VEND1 
						FROM ${principalDb}.cad_nf cnf 
						INNER JOIN ${principalDb}.transacoes ct ON ct.CODIGO = cnf.TRANSACAO AND ct.GERAR_BI = 'S'
						WHERE cnf.VEND1 IS NOT NULL AND cnf.VEND1 != 0 
						  AND cnf.CLI_FOR = 'C' 
						  AND cnf.TOTAL_NF > 0
					)
					OR \`cad_vend\`.\`CODIGO\` IN (
						SELECT DISTINCT vnf.VENDEDOR 
						FROM ${principalDb}.vend_nf vnf 
						INNER JOIN ${principalDb}.cad_nf cnf ON cnf.CODIGO = vnf.COD_NF 
						INNER JOIN ${principalDb}.transacoes ct ON ct.CODIGO = cnf.TRANSACAO AND ct.GERAR_BI = 'S'
						WHERE vnf.VENDEDOR IS NOT NULL AND vnf.VENDEDOR != 0 
						  AND cnf.CLI_FOR = 'C' 
						  AND cnf.TOTAL_NF > 0
					)
				)
			)`;
		}

		params.ativo = 'S';
		where.push(Sequelize.where(Sequelize.literal(sqlCondicao), 1));
	} else {
		if (typeof params.tipo !== 'undefined' && params.tipo != '') {
			where.push({ tipo: params.tipo });
		}

		// Filtra os colaboradores pelo código do departamento
		if (typeof params.departamento_id !== 'undefined' && params.departamento_id != '') {
			where.push({ departamento_id: params.departamento_id });
		}

		// Filtros da tela Parâmetros > Colaboradores (S/N)
		for (const campo of ['bloqueado', 'acesso', 'supervisor', 'comissionado']) {
			const valor = String(params[campo] || '').toUpperCase();
			if (valor === 'S') where.push({ [campo]: 'S' });
			else if (valor === 'N') where.push(Sequelize.where(Sequelize.literal(`COALESCE(\`cad_vend\`.\`${campo.toUpperCase()}\`, 'N')`), { [Op.ne]: 'S' }));
		}
		if (params.grupo_usuario_id !== undefined && params.grupo_usuario_id !== '') {
			where.push({ grupo_usuario_id: Number(params.grupo_usuario_id) || null });
		}
	}

	// Filtro avançado já compilado pelo controller (catálogo de controllers/vendas/colaborador_filtros.js)
	if (params.avancado_sql) where.push(Sequelize.where(Sequelize.literal(`(${params.avancado_sql})`), 1));

	// Ordem: atributos do model ou uma das colunas extras escolhidas na grid (col_<chave>); o resto cai no código
	const ordemPedida = params.ordem;
	const condicaoLista = helper.criaCondicaoLista(params, where);
	const extras = params.colunas_extra || [];
	if (ordemPedida !== undefined) {
		const [[campo, direcao]] = condicaoLista.order;
		const dir = String(direcao).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (extras.some(([, alias]) => alias === `col_${campo}`)) condicaoLista.order = [[Sequelize.literal(`\`col_${campo}\``), dir]];
		else if (Colaborador.rawAttributes[campo]) condicaoLista.order = [[campo, dir], ['codigo', 'ASC']];
		else condicaoLista.order = [['codigo', dir]];
	}
	let total = await Colaborador.count({ where: condicaoLista.where });
	if (params.somente_total) return { total, data: [] };
	if (extras.length) condicaoLista.attributes = { include: extras.map(([sql, alias]) => [Sequelize.literal(sql), alias]) };
	let colaboradores = await Colaborador.findAll(condicaoLista);
	
	return {total, data: colaboradores}
}

module.exports.details = async function(params) {
	let colaborador = await Colaborador.findOne({ where: { codigo: params.codigo }});

	if(colaborador != null){
		colaborador = colaborador.dataValues

		const permissoes = await Permissoes.findAll({where: {colaborador: colaborador.codigo}})
		colaborador.permissoes = []
		for(let i = 0; i < permissoes.length; i++){
			colaborador.permissoes.push(permissoes[i].dataValues)
		}

        let setVend = await SetorVendedor.findAll({ where: {vendedor: colaborador.codigo }})
		colaborador.setores = []
        for(let i = 0; i < setVend.length; i++){
            let setor = await Setor.findOne({ where: {codigo: setVend[i].dataValues.setor, ativo: 'S'}})
			if (!setor) continue
			setor = setor.dataValues
			setor.padrao = setVend[i].dataValues.padrao
			colaborador.setores.push(setor)
		}

		if (colaborador.tipo_pedido != 0 && colaborador.tipo_pedido != null) {
			let tipo_pedido = await TipoPedido.findOne({ where: { codigo: colaborador.tipo_pedido } })
			if (tipo_pedido) colaborador.tipo_pedido_model = tipo_pedido.dataValues;
		}

		if (colaborador.centro_custo != 0) {
			let centro_custo = await CentroCusto.findOne({ where: { codigo: colaborador.centro_custo } })
			if (centro_custo) colaborador.centro_custo_model = centro_custo.dataValues;
		}
	}
	
	return colaborador
}