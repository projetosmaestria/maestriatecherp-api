const Op = require('sequelize').Op;
const nodemailer = require('nodemailer'); 
const Pedido = require('../../models/vendas/pedido');
const PedidoItem = require('../../models/vendas/pedido_item');
const PedidoItemServico = require('../../models/vendas/pedido_item_servico');
const PedidoSaxWeb = require('../../models/vendas/pedido_saxweb');
const Servico = require('../../models/compra/servico');
const Cliente = require('../../models/geral/cliente')
const Vendedor = require('../../models/vendas/colaborador')
const Empresa = require('../../models/parametro/empresa')
const TabPrecos = require('../../models/financeiro/tabela_preco')
const Setor = require('../../models/compra/setor')
const Produto = require('../../models/compra/produto')
const CentroCusto = require('../../models/financeiro/centro_custo')
const TipoOS = require('../../models/vendas/tipo_os');
const Projeto = require('../../models/geral/projeto');
const TipoPedido = require('../../models/vendas/tipo_pedido');
const helper = require('../../utils/helper.util');
const Fornecedor = require('../../models/compra/fornecedor');
const Serie = require('../../models/vendas/serie');
const Parcela = require('../../models/vendas/parcela');
const FormaPagamento = require('../../models/financeiro/forma_pagamento');
const TipoReceb = require('../../models/financeiro/tipo_recebimento');
const ProdutoCliente = require('../../models/vendas/produto_cliente');
const FotoLaudo = require('../../models/vendas/foto_laudo');
const Marca = require('../../models/geral/marca');
const Status = require('../../models/vendas/status');
const LogStatus = require('../../models/vendas/log_status');
const NotaFiscal = require("../../models/vendas/nota_fiscal");
const ContasReceber = require('../../models/financeiro/contas_receber');
const Hashids = require("hashids/cjs");
const PedidoItemHistorico = require('../../models/vendas/pedido_item_historico');
const Rastreamento = require('../../models/geral/rastreamento');
const PedidoItemServicoHistorico = require('../../models/vendas/pedido_item_servico_historico');
const TemplateEmails = require('../../templates/emailsTemplate')
const http = require('http')
const fetch = require("node-fetch");
const bancoEmpresa = require('../../utils/banco_empresa');

async function pedidoItem(pedido) {
	if (pedido.itens_historico == true) {
		const itens = await PedidoItem.findAll({ where: { orcamento: pedido.codigo } })
		for (let i = 0; i < itens.length; i++) {
			itemHistorico = await PedidoItemHistorico.create(itens[i].dataValues)
		}
	}

	// Lista vazia ou ausente não apaga os itens (antes um PUT com [] apagava tudo)
	if(Array.isArray(pedido.produtos) && pedido.produtos.length){
		
		let item_ids = []
		let falhou = false
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].orcamento = pedido.codigo

			// VALORES PADRÃO PARA OS CAMPOS DE IMPOSTO E CAMPOS GERAIS
			if(pedido.produtos[i].grade == null) pedido.produtos[i].grade = 0
			if(pedido.produtos[i].padronizado == null) pedido.produtos[i].padronizado = 0
			if(pedido.produtos[i].complemento == null) pedido.produtos[i].complemento = ''
			if(pedido.produtos[i].unidade == null || pedido.produtos[i].unidade === '') pedido.produtos[i].unidade = 'UND'
			if(pedido.produtos[i].item_unid == null) pedido.produtos[i].item_unid = 1
			if(pedido.produtos[i].quantidade == null) pedido.produtos[i].quantidade = 0
			if(pedido.produtos[i].unitario == null) pedido.produtos[i].unitario = 0
			if(pedido.produtos[i].desconto == null) pedido.produtos[i].desconto = 0
			if(pedido.produtos[i].total_liq == null) pedido.produtos[i].total_liq = (parseFloat(pedido.produtos[i].quantidade) * parseFloat(pedido.produtos[i].unitario)) - parseFloat(pedido.produtos[i].desconto) || 0
			if(pedido.produtos[i].frete == null) pedido.produtos[i].frete = 0
			if(pedido.produtos[i].peso == null) pedido.produtos[i].peso = 0
			if(pedido.produtos[i].tabela_preco == null) pedido.produtos[i].tabela_preco = 0

			// Tributos PIS/COFINS
			if(pedido.produtos[i].regra_pis_cofins == null) pedido.produtos[i].regra_pis_cofins = 0
			if(pedido.produtos[i].aliquota_pis == null) pedido.produtos[i].aliquota_pis = 0
			if(pedido.produtos[i].incidencia_pis == null) pedido.produtos[i].incidencia_pis = 0
			if(pedido.produtos[i].cst_pis == null || pedido.produtos[i].cst_pis === '') pedido.produtos[i].cst_pis = '99'
			if(pedido.produtos[i].aliquota_cofins == null) pedido.produtos[i].aliquota_cofins = 0
			if(pedido.produtos[i].incidencia_cofins == null) pedido.produtos[i].incidencia_cofins = 0
			if(pedido.produtos[i].cst_cofins == null || pedido.produtos[i].cst_cofins === '') pedido.produtos[i].cst_cofins = '99'

			// Tributos ICMS / DIFAL
			if(pedido.produtos[i].regra_icms == null) pedido.produtos[i].regra_icms = 0
			if(pedido.produtos[i].aliquota_icms == null) pedido.produtos[i].aliquota_icms = 0
			if(pedido.produtos[i].incidencia_icms == null) pedido.produtos[i].incidencia_icms = 0
			if(pedido.produtos[i].base_icms == null) pedido.produtos[i].base_icms = 0
			if(pedido.produtos[i].valor_icms == null) pedido.produtos[i].valor_icms = 0
			if(pedido.produtos[i].aliquota_difal == null) pedido.produtos[i].aliquota_difal = 0
			if(pedido.produtos[i].cst == null || pedido.produtos[i].cst === '') pedido.produtos[i].cst = '090'
			if(pedido.produtos[i].difer == null) pedido.produtos[i].difer = 0

			// Tributos IPI
			if(pedido.produtos[i].regra_ipi == null) pedido.produtos[i].regra_ipi = 0
			if(pedido.produtos[i].cst_ipi == null) pedido.produtos[i].cst_ipi = ''
			if(pedido.produtos[i].tipo_tributo_ipi == null || (pedido.produtos[i].tipo_tributo_ipi !== 'A' && pedido.produtos[i].tipo_tributo_ipi !== 'V')) pedido.produtos[i].tipo_tributo_ipi = 'A'
			if(pedido.produtos[i].aliq_val_ipi == null) pedido.produtos[i].aliq_val_ipi = 0
			if(pedido.produtos[i].subtrai_desconto_base_ipi == null) pedido.produtos[i].subtrai_desconto_base_ipi = 'N' 

			// FCP
			if(pedido.produtos[i].regra_fcp == null) pedido.produtos[i].regra_fcp = 0
			if(pedido.produtos[i].aliquota_fcp == null) pedido.produtos[i].aliquota_fcp = 0

			// Garantir valores 0 para qtde_separada e qtde_faturada
			let sep = (pedido.produtos[i].qtde_separada !== undefined && pedido.produtos[i].qtde_separada !== null && pedido.produtos[i].qtde_separada !== '')
				? pedido.produtos[i].qtde_separada
				: ((pedido.produtos[i].qtd_separada !== undefined && pedido.produtos[i].qtd_separada !== null && pedido.produtos[i].qtd_separada !== '') ? pedido.produtos[i].qtd_separada : 0);
			pedido.produtos[i].qtd_separada = parseFloat(sep) || 0;
			pedido.produtos[i].qtde_separada = pedido.produtos[i].qtd_separada;

			let fat = (pedido.produtos[i].qtde_faturada !== undefined && pedido.produtos[i].qtde_faturada !== null && pedido.produtos[i].qtde_faturada !== '')
				? pedido.produtos[i].qtde_faturada
				: ((pedido.produtos[i].qtd_faturada !== undefined && pedido.produtos[i].qtd_faturada !== null && pedido.produtos[i].qtd_faturada !== '') ? pedido.produtos[i].qtd_faturada : 0);
			pedido.produtos[i].qtd_faturada = parseFloat(fat) || 0;
			pedido.produtos[i].qtde_faturada = pedido.produtos[i].qtd_faturada;

			try {
				let item = await PedidoItem.findOne({
					where: {
						orcamento: pedido.produtos[i].orcamento, 
						sequencia: pedido.produtos[i].sequencia,
					}
				})
				
				let itemSalvo;
				if(item == null){
					itemSalvo = await PedidoItem.create(pedido.produtos[i])
				}else{
					// Separado e faturado são da separação e do faturamento: alterar o item não os zera
					const { qtd_separada, qtde_separada, qtd_faturada, qtde_faturada, ...semQuantidades } = pedido.produtos[i];
					itemSalvo = await item.update(semQuantidades)
				}
				if (itemSalvo && itemSalvo.codigo) {
					item_ids.push(itemSalvo.codigo)
				}
			} catch (errItem) {
				falhou = true
				console.error(`❌ [pedidoItem] Erro ao gravar item sequencia ${pedido.produtos[i].sequencia} do orçamento ${pedido.codigo}:`, errItem);
			}
		}

		// Com falha em algum item, não remove nada (o item com erro sumiria junto)
		const itens = falhou ? [] : await PedidoItem.findAll({where: {orcamento: pedido.codigo }})
		
		for(let i = 0; i < itens.length; i++){
			let achou = false
			for(let x = 0; x < item_ids.length; x++){
				if(!achou && itens[i].codigo == item_ids[x]){
					achou = true
				}
			}

			if(!achou){
				await PedidoItem.destroy({ where: {codigo: itens[i].dataValues.codigo }})
			}
		}
	}
}

async function pedidoItemServico(pedido) {
	if (pedido.itens_historico == true) {
		const itens = await PedidoItemServico.findAll({ where: { orcamento: pedido.codigo } })
		for (let i = 0; i < itens.length; i++) {
			itemHistorico = await PedidoItemServicoHistorico.create(itens[i].dataValues)
		}
	}

	// Lista vazia ou ausente não apaga os serviços
	if(Array.isArray(pedido.servicos) && pedido.servicos.length){
		
		let item_ids = []
		for(let i = 0; i < pedido.servicos.length; i++){
			pedido.servicos[i].orcamento = pedido.codigo

			let item = await PedidoItemServico.findOne({
				where: {
					orcamento: pedido.servicos[i].orcamento, 
					sequencia: pedido.servicos[i].sequencia,
				}
			})
			if(item == null){
				itemSalvo = await PedidoItemServico.create(pedido.servicos[i])
			}else{
				itemSalvo = await item.update(pedido.servicos[i])
			}
			item_ids.push(itemSalvo.codigo)
		}

		const itens = await PedidoItemServico.findAll({where: {orcamento: pedido.codigo }})
		
		for(let i = 0; i < itens.length; i++){
			let achou = false
			for(let x = 0; x < item_ids.length; x++){
				if(!achou && itens[i].codigo == item_ids[x]){
					achou = true
				}
			}

			if(!achou){
				await PedidoItemServico.destroy({ where: {codigo: itens[i].dataValues.codigo }})
			}
		}
	}
}

async function pedidoParcela(pedido){
	// Lista vazia ou ausente não apaga as parcelas
	if(Array.isArray(pedido.parcelas) && pedido.parcelas.length){
		
		let max_parcela = 0
		for(let i = 0; i < pedido.parcelas.length; i++){
			pedido.parcelas[i].orcamento = pedido.codigo
			
			let item = await Parcela.findOne({
				where: {
					orcamento: pedido.parcelas[i].orcamento, 
					parcela: pedido.parcelas[i].parcela,
				}
			})
			if(item == null){
				itemSalvo = await Parcela.create(pedido.parcelas[i])
			}else{
				itemSalvo = await item.update(pedido.parcelas[i])
			}
			
			if(max_parcela < itemSalvo.parcela){
				max_parcela = itemSalvo.parcela
			}
		}

		await Parcela.destroy({ where: {orcamento: pedido.codigo, parcela: {[Op.gt]: max_parcela}}})
	}
}

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		const matchingClients = await Cliente.findAll({
			where: {
				[Op.or]: [
					{ nome: { [Op.like]: `%${params.texto}%` } },
					{ apelido: { [Op.like]: `%${params.texto}%` } }
				]
			},
			attributes: ['codigo']
		});
		const clientIds = matchingClients.map(c => c.getDataValue('codigo'));

		const matchingVendors = await Vendedor.findAll({
			where: {
				[Op.or]: [
					{ nome: { [Op.like]: `%${params.texto}%` } },
					{ apelido: { [Op.like]: `%${params.texto}%` } }
				]
			},
			attributes: ['codigo']
		});
		const vendorIds = matchingVendors.map(v => v.codigo);

		where.push({
			[Op.or]: [
				{ codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` } },
				{ id_interna: { [Op.like]: `%${params.texto}%` } },
				{ cod_externo: { [Op.like]: `%${params.texto}%` } },
				{ cliente: { [Op.in]: clientIds } },
				{ vendedor: { [Op.in]: vendorIds } }
			]
		});
	}
	
	// Busca por código do pedido (codigo_pedido)
	if (typeof params.codigo_pedido !== 'undefined' && params.codigo_pedido != '') {
		let codStr = String(params.codigo_pedido).trim();
		let codDecoded = helper.verificarDecodificarPk(codStr);
		let conds = [
			{ id_interna: { [Op.like]: `%${codStr}%` } },
			{ cod_externo: { [Op.like]: `%${codStr}%` } }
		];
		if (!isNaN(codDecoded)) {
			conds.push({ codigo: codDecoded });
		}
		if (!isNaN(codStr)) {
			conds.push({ codigo: parseInt(codStr) });
		}
		where.push({ [Op.or]: conds });
	}

	// Busca por código e nome do cliente (mesmo input: cliente_busca)
	if (typeof params.cliente_busca !== 'undefined' && params.cliente_busca != '') {
		let termo = String(params.cliente_busca).trim();
		let codDecoded = helper.verificarDecodificarPk(termo);
		let orConditions = [
			{ nome: { [Op.like]: `%${termo}%` } },
			{ apelido: { [Op.like]: `%${termo}%` } }
		];
		if (!isNaN(codDecoded)) {
			orConditions.push({ codigo: codDecoded });
		} else if (!isNaN(termo)) {
			orConditions.push({ codigo: parseInt(termo) });
		}
		const matchingClients = await Cliente.findAll({
			where: { [Op.or]: orConditions },
			attributes: ['codigo']
		});
		const clientIds = matchingClients.map(c => c.getDataValue('codigo'));
		let pedCliOr = [];
		if (clientIds.length > 0) {
			pedCliOr.push({ cliente_id: { [Op.in]: clientIds } });
		}
		if (!isNaN(codDecoded)) {
			pedCliOr.push({ cliente_id: codDecoded });
		} else if (!isNaN(termo)) {
			pedCliOr.push({ cliente_id: parseInt(termo) });
		}
		if (pedCliOr.length > 0) {
			where.push({ [Op.or]: pedCliOr });
		} else {
			where.push({ cliente_id: -1 });
		}
	}

	// Busca por código e nome do vendedor (mesmo input: vendedor_busca)
	if (typeof params.vendedor_busca !== 'undefined' && params.vendedor_busca != '') {
		let termo = String(params.vendedor_busca).trim();
		let codDecoded = helper.verificarDecodificarPk(termo);
		let orConditions = [
			{ nome: { [Op.like]: `%${termo}%` } },
			{ apelido: { [Op.like]: `%${termo}%` } }
		];
		if (!isNaN(codDecoded)) {
			orConditions.push({ codigo: codDecoded });
		} else if (!isNaN(termo)) {
			orConditions.push({ codigo: parseInt(termo) });
		}
		const matchingVendors = await Vendedor.findAll({
			where: { [Op.or]: orConditions },
			attributes: ['codigo']
		});
		const vendorIds = matchingVendors.map(v => v.codigo);
		let pedVendOr = [];
		if (vendorIds.length > 0) {
			pedVendOr.push({ vendedor_id: { [Op.in]: vendorIds } });
		}
		if (!isNaN(codDecoded)) {
			pedVendOr.push({ vendedor_id: codDecoded });
		} else if (!isNaN(termo)) {
			pedVendOr.push({ vendedor_id: parseInt(termo) });
		}
		if (pedVendOr.length > 0) {
			where.push({ [Op.or]: pedVendOr });
		} else {
			where.push({ vendedor_id: -1 });
		}
	}

	// Busca por valor de e até (valor_de, valor_ate)
	const parseValorMoeda = (val) => {
		if (typeof val === 'number') return val;
		if (val === undefined || val === null || String(val).trim() === '') return null;
		let s = String(val).trim().replace('R$', '').trim();
		if (s.includes(',') && s.includes('.')) {
			s = s.replace(/\./g, '').replace(',', '.');
		} else if (s.includes(',')) {
			s = s.replace(',', '.');
		}
		let num = parseFloat(s);
		return isNaN(num) ? null : num;
	};

	let valDe = parseValorMoeda(params.valor_de);
	let valAte = parseValorMoeda(params.valor_ate);

	if (valDe !== null && valAte !== null) {
		if (valDe === valAte) {
			where.push({ total_geral: valDe });
		} else {
			let minVal = Math.min(valDe, valAte);
			let maxVal = Math.max(valDe, valAte);
			where.push({ total_geral: { [Op.between]: [minVal, maxVal] } });
		}
	} else if (valDe !== null) {
		where.push({ total_geral: { [Op.gte]: valDe } });
	} else if (valAte !== null) {
		where.push({ total_geral: { [Op.lte]: valAte } });
	}

	if (typeof params.cliente !== 'undefined' && params.cliente != '') {
		where.push({ [Op.and]: { cliente: params.cliente }});
	}

	if (typeof params.filial !== 'undefined' && params.filial != '') {
		where.push({ [Op.and]: { filial: params.filial }});
	}

	if (typeof params.projeto !== 'undefined' && params.projeto != '') {
		where.push({ [Op.and]: { id_projeto: params.projeto }});
	}

	if (typeof params.id_atividade !== 'undefined' && params.id_atividade != '') {
		where.push({ [Op.and]: { id_atividade: params.id_atividade }});
	}

	if (typeof params.data_inicial !== 'undefined' && params.data_inicial != '') {
		let dataIni = params.data_inicial;
		if (dataIni.length === 10) dataIni += ' 00:00:00';
		where.push({ [Op.and]: { data_cadastro: { [Op.gte]: dataIni } } });
	}

	if (typeof params.data_final !== 'undefined' && params.data_final != '') {
		let dataFim = params.data_final;
		if (dataFim.length === 10) dataFim += ' 23:59:59';
		where.push({ [Op.and]: { data_cadastro: { [Op.lte]: dataFim } } });
	}

	if (typeof params.situacao !== 'undefined' && params.situacao != '') {
		let sit = Array.isArray(params.situacao) ? params.situacao : params.situacao.toString().split(',');
		sit = sit.filter(s => s && s.trim() !== '');
		if (sit.length > 0) {
			where.push({ [Op.and]: { situacao: { [Op.in]: sit } } });
		}
	}

	if (typeof params.not_situacao !== 'undefined' && params.not_situacao != '') {
		let notSit = Array.isArray(params.not_situacao) ? params.not_situacao : params.not_situacao.toString().split(',');
		notSit = notSit.filter(s => s && s.trim() !== '');
		if (notSit.length > 0) {
			where.push({ [Op.and]: { situacao: { [Op.notIn]: notSit } } });
		}
	}

	if (typeof params.tipo !== 'undefined' && params.tipo != '') {
		let tip = Array.isArray(params.tipo) ? params.tipo : params.tipo.toString().split(',');
		tip = tip.filter(t => t && t.trim() !== '');
		if (tip.length > 0) {
			where.push({ [Op.and]: { tipo: { [Op.in]: tip } } });
		}
	}

	if (typeof params.not_tipo !== 'undefined' && params.not_tipo != '') {
		let notTip = Array.isArray(params.not_tipo) ? params.not_tipo : params.not_tipo.toString().split(',');
		notTip = notTip.filter(t => t && t.trim() !== '');
		if (notTip.length > 0) {
			where.push({ [Op.and]: { tipo: { [Op.notIn]: notTip } } });
		}
	}

	// Regras específicas por contexto de tela
	if (params.tela === 'sales') {
		// 1. Não trazer pedidos com situação 'EA' e tipo diferente de 3, 4 e 5:
		where.push({
			[Op.not]: {
				[Op.and]: [
					{ situacao: 'EA' },
					{
						[Op.or]: [
							{ tipo: { [Op.notIn]: [3, 4, 5, '3', '4', '5'] } },
							{ tipo: null }
						]
					}
				]
			}
		});

		// 2. Situações CA, RE, BM, FI filtradas não podem ser do tipo 3, 4 e 5:
		where.push({
			[Op.not]: {
				[Op.and]: [
					{ situacao: { [Op.in]: ['CA', 'RE', 'BM', 'FI'] } },
					{ tipo: { [Op.in]: [3, 4, 5, '3', '4', '5'] } }
				]
			}
		});

		// 3. Na listagem padrão (sem situação enviada), não trazer pedidos com situação EA, CA, RE, BM, FI:
		if (typeof params.situacao === 'undefined' || params.situacao === '' || (Array.isArray(params.situacao) && params.situacao.length === 0)) {
			where.push({
				situacao: {
					[Op.notIn]: ['EA', 'CA', 'RE', 'BM', 'FI']
				}
			});
		}
	} else if (params.tela === 'quotes') {
		// Orçamentos: apenas pedidos com situação 'EA' e tipo diferente de 3, 4 e 5
		where.push({
			situacao: 'EA',
			[Op.or]: [
				{ tipo: { [Op.notIn]: [3, 4, 5, '3', '4', '5'] } },
				{ tipo: null }
			]
		});
	} else if (params.tela === 'work_orders') {
		// Ordens de Serviço: pedidos do tipo = 3
		where.push({
			tipo: 3
		});
	} else if (params.tela === 'separacao') {
		// Separação de pedidos no aplicativo mobile:
		// Se a empresa possui status configurados no grid empresa_param_status_separacao, filtra apenas por eles
		try {
			const EmpresaParamStatusSeparacao = require('../../models/parametro/empresa_param_status_separacao');
			let empresaFiltro = params.filial;
			if (!empresaFiltro && params.user && params.user.filial) {
				empresaFiltro = params.user.filial;
			}
			if (empresaFiltro) {
				const idEmpresa = parseInt(helper.verificarDecodificarPk(empresaFiltro), 10);
				if (!isNaN(idEmpresa) && idEmpresa > 0) {
					const statusConfigurados = await EmpresaParamStatusSeparacao.findAll({
						where: { empresa_id: idEmpresa },
						attributes: ['status_id']
					});
					if (statusConfigurados && statusConfigurados.length > 0) {
						const statusIds = statusConfigurados.map(s => s.status_id);
						where.push({ status: { [Op.in]: statusIds } });
					}
				}
			}
		} catch (errSepStatus) {
			console.error("Erro ao aplicar filtro de status configurados para separação:", errSepStatus);
		}
	}

	if (typeof params.status !== 'undefined' && params.status != '') {
		let st = Array.isArray(params.status) ? params.status : params.status.toString().split(',');
		st = st.filter(s => s && String(s).trim() !== '');
		if (st.length > 0) {
			where.push({ [Op.and]: { status: { [Op.in]: st } } });
		}
	}
	if (typeof params.caminho_fotos !== 'undefined' && params.caminho_fotos != '') {
		where.push({ [Op.and]: { caminho_fotos: params.caminho_fotos }});
	}

	if (typeof params.prioridade !== 'undefined' && params.prioridade !== '' && params.prioridade !== 'todos') {
		if (params.prioridade === 'sem_prioridade') {
			where.push({
				[Op.or]: [
					{ prioridade: null },
					{ prioridade: { [Op.notIn]: [0, 1, 2] } }
				]
			});
		} else {
			let prioNum = parseInt(params.prioridade, 10);
			if (!isNaN(prioNum)) {
				where.push({ prioridade: prioNum });
			}
		}
	}

	//begin regras para dashboard tecnico
	if (typeof params.tecnico_orcamento !== 'undefined' && params.tecnico_orcamento != '' && typeof params.tecnico_execucao == 'undefined' && params.tecnico_execucao == '') {
		let tec = params.tecnico_orcamento.split(',')

		var where_tec = [];
		where_tec.push({ tecnico_orcamento_os_id: { [Op.in]: tec } });
		if (tec.includes('0')) {
			where_tec.push({ tecnico_orcamento_os_id: { [Op.eq]: null } });
		}
		where.push({ [Op.or]: where_tec });
	}

	if (typeof params.tecnico_execucao !== 'undefined' && params.tecnico_execucao != '') {
		let tec = params.tecnico_execucao.split(',')

		var where_tec = [];
		where_tec.push({
			[Op.or]: [
				{
					[Op.and]:
						{ tecnico_orcamento_os_id: { [Op.in]: tec }, tecnico_execucao_os_id: { [Op.eq]: null } }
				},
				{ tecnico_execucao_os_id: { [Op.in]: tec } }
			]
		});

		where.push({ [Op.or]: where_tec });
	}
	//end regras para dashboard tecnico

	const isSupervisor = (params.user && params.user.supervisor && params.user.supervisor.toString().trim().toUpperCase() === 'S');
	const permissao = isSupervisor || await helper.verificarPermissao('017.13', params.user.id);
	if (!isSupervisor && !permissao){
		where.push({ [Op.and]: { vendedor: params.user.id }})
	}

    let pedidos = await Pedido.findAll(helper.criaCondicaoLista(params, where));
	
	let lista_pedidos = []
	for(let i = 0; i < pedidos.length; i++){
		let pedido = pedidos[i].dataValues
		pedido.filial_id = await Empresa.findOne({ where: { codigo: pedido.filial_id } })
		pedido.cliente = await Cliente.findOne({ where: { codigo: pedido.cliente_id }})
		pedido.vendedor = await Vendedor.findOne({ where: { codigo: pedido.vendedor_id } })
		// pedido.status = await Status.findOne({ where: { codigo: pedido.status } })
		//pedido.tipo = await TipoPedido.findOne({ where: { codigo: pedido.tipo_pedido_id } })
		let status = await Status.findOne({ where: { codigo: pedido.status } })
		if (status != null) {
			pedido.status = status.dataValues;
		} else {
			pedido.status = {
				codigo: (pedido.status !== undefined && pedido.status !== null) ? pedido.status : 0,
				descricao: (pedido.status === 0 || pedido.status == null) ? 'Início' : `Status ${pedido.status}`
			};
		}
		let tipo = await TipoPedido.findOne({ where: { codigo: pedido.tipo_pedido_id } })
		if (tipo != null) {
			pedido.tipo_pedido = tipo.dataValues
		}
		
		// Busca itens do pedido para contar
		const pedidoItens = await PedidoItem.findAll({ where: { orcamento: pedido.codigo } });
		let totalItens = pedidoItens.length;
		let totalOpGeradas = 0;

		if (totalItens > 0) {
			try {
				const dbProducao = require('../../databases/sq_producao');
				const [vinculos] = await dbProducao.query(
					`SELECT pp.ITEM, pr.PRODUTO
					 FROM ped_prod pp
					 INNER JOIN producoes pr ON pr.CODIGO = pp.PRODUCAO
					 WHERE pp.PEDIDO = ?`,
					{ replacements: [pedido.codigo] }
				);

				pedidoItens.forEach(item => {
					const temOp = vinculos.some(v =>
						(v.ITEM !== null && String(v.ITEM) === String(item.sequencia)) ||
						(v.ITEM !== null && String(v.ITEM) === String(item.codigo)) ||
						(v.ITEM === null && String(v.PRODUTO) === String(item.produto))
					);
					if (temOp) {
						totalOpGeradas++;
					}
				});
			} catch (err) {
				console.error("Erro ao verificar OPs do pedido:", err);
			}
		}

		let marcasText = "";
		if (totalItens > 0) {
			try {
				const prodIds = [...new Set(pedidoItens.map(item => item.produto).filter(p => p > 0))];
				if (prodIds.length > 0) {
					const produtos = await Produto.findAll({
						where: { codigo: prodIds },
						attributes: ['marca_id']
					});
					const marcaIds = [...new Set(produtos.map(p => p.marca_id).filter(id => id > 0))];
					if (marcaIds.length > 0) {
						const marcas = await Marca.findAll({
							where: { codigo: marcaIds },
							attributes: ['descricao']
						});
						const marcasNomes = [...new Set(marcas.map(m => m.descricao.trim()).filter(Boolean))];
						marcasText = marcasNomes.join(' / ');
					}
				}
			} catch (err) {
				console.error("Erro ao buscar marcas dos produtos do pedido:", err);
			}
		}

		let valorTotalProdutos = parseFloat(pedido.total_produtos) || 0;
		if (valorTotalProdutos === 0 && pedidoItens.length > 0) {
			valorTotalProdutos = pedidoItens.reduce((acc, it) => {
				const qtd = parseFloat(it.quantidade) || 0;
				const unit = parseFloat(it.unitario) || 0;
				const totalItem = parseFloat(it.total_liq) || (qtd * unit);
				return acc + totalItem;
			}, 0);
		}
		pedido.total_produtos = valorTotalProdutos;
		pedido.total_itens = totalItens;
		pedido.qtd_itens = totalItens;
		pedido.total_produtos_qtd = totalItens;
		pedido.total_op_geradas = totalOpGeradas;
		pedido.marcas = marcasText || "—";
		
		pedido.token = await PedidoSaxWeb.findOne({ where: { pedido_id: pedido.codigo }})
		lista_pedidos.push(pedido)
	}
	lista_pedidos.total = await Pedido.count({ where });
	
	return lista_pedidos
}

module.exports.details = async function(params) {
	let pedido = null

	let where = { codigo: params.codigo }
	let permissao = true;
	const isSupervisor = (params.supervisor && params.supervisor.toString().trim().toUpperCase() === 'S');
	if (params.userId !== undefined && !isSupervisor) {
		permissao = await helper.verificarPermissao('017.13', params.userId);
	}
	if (!isSupervisor && !permissao){
		where.vendedor = params.userId
	}

	if( params.codigo != undefined ){
		pedido = await Pedido.findOne({ where });
	}else if(params.token){
		const saxweb = await PedidoSaxWeb.findOne({ where: { hash: params.token }})
		if(saxweb != null){
			pedido = await Pedido.findOne({ where: { codigo: saxweb.dataValues.pedido_id }});
		}
	}
	
	if(pedido != null){
		pedido = pedido.dataValues
		
		pedido.cliente = await Cliente.findOne({ where: { codigo: pedido.cliente_id, ativo: 'S' }})
		if(pedido.cliente != null){
			pedido.cliente = pedido.cliente.dataValues
		}
		pedido.filial = await Empresa.findOne({ where: { codigo: pedido.filial_id, ativo: 'S' }})
		if(pedido.filial != null){
			pedido.filial = pedido.filial.dataValues
		}
		pedido.vendedor = await Vendedor.findOne({ where: { codigo: pedido.vendedor_id, ativo: 'S' }})
		if(pedido.vendedor != null){
			pedido.vendedor = pedido.vendedor.dataValues
		}
		pedido.status = await Status.findOne({ where: { codigo: pedido.status, situacao: 'True' }})
		if(pedido.status != null){
			pedido.status = pedido.status.dataValues
		}

		if (pedido.tecnico_orcamento_os_id != null) {
			pedido.tecnico_orcamento = await Vendedor.findOne({ where: { codigo: pedido.tecnico_orcamento_os_id } })
			if (pedido.tecnico_orcamento != null)
				pedido.tecnico_orcamento = pedido.tecnico_orcamento.dataValues
		}
		if (pedido.tecnico_execucao_os_id != null) {
			pedido.tecnico_execucao = await Vendedor.findOne({ where: { codigo: pedido.tecnico_execucao_os_id } })
			if (pedido.tecnico_execucao != null)
				pedido.tecnico_execucao = pedido.tecnico_execucao.dataValues
		}
		
		pedido.serie = await Serie.findOne({ where: { codigo: pedido.serie_id }})
		pedido.intermediador_marketplace = await Fornecedor.findOne({ where: { codigo: pedido.intermediador_marketplace_id, ativo: 'S' }})
		pedido.intermediador_pagamento = await Fornecedor.findOne({ where: { codigo: pedido.intermediador_pagamento_id, ativo: 'S' }})
		pedido.transportadora = await Fornecedor.findOne({ where: { codigo: pedido.transportadora_id }})
		pedido.forma_pagamento = await FormaPagamento.findOne({ where: { codigo: pedido.forma_pagamento_id }})
		
		let parcelas = await Parcela.findAll({ where: { orcamento: pedido.codigo }})
		for(let i = 0; i < parcelas.length; i++){
			parcelas[i] = parcelas[i].dataValues
			let tipo_receb = await TipoReceb.findOne({ where: {codigo: parcelas[i].tipo_receb}})
			if(tipo_receb != null){
				parcelas[i].tipo_receb = tipo_receb.dataValues
			}
		}
		pedido.parcelas = parcelas
		
		let tab = await TabPrecos.findOne({ where: { codigo: pedido.tabela_id, ativo: 'S' }})
		if(tab != null){
			pedido.tabela = tab.dataValues
		}
		
		pedido.setor = await Setor.findOne({ where: { codigo: pedido.setor_id, ativo: 'S' }})
		if(pedido.setor != null){
			pedido.setor = pedido.setor.dataValues
		}
		pedido.centro_custo = await CentroCusto.findOne({ where: { codigo: pedido.centro_custo_id, ativo: 'S' }})
		if(pedido.centro_custo != null){
			pedido.centro_custo = pedido.centro_custo.dataValues
		}
		let tipo = await TipoPedido.findOne({ where: { codigo: pedido.tipo_pedido_id, ativo: 1 }})
		if(tipo != null){
			pedido.tipo_pedido = tipo.dataValues
		}
		
		let produto_cliente = await ProdutoCliente.findOne({ where: {codigo: pedido.cod_prod_os}})
		if(produto_cliente != null){
			pedido.produto_cliente = produto_cliente.dataValues
			if(pedido.produto_cliente != null){
				pedido.produto_cliente.marca = null
				let marca = await Marca.findOne({ where: {codigo: pedido.produto_cliente.marca_id}})
				if(marca != null){
					pedido.produto_cliente.marca = marca.dataValues
				}
			}
		}
		
		
		const Parametros = require('../../models/parametro/parametros');
		const param = await Parametros.findOne()

		pedido.foto_laudo = await FotoLaudo.findAll({ where: {laudo: pedido.codigo}})
		for(let i = 0; i < pedido.foto_laudo.length; i++){
			pedido.foto_laudo[i] = pedido.foto_laudo[i].dataValues
			pedido.foto_laudo[i].foto = Buffer.from(pedido.foto_laudo[i].foto, 'base64').toString('ascii').replace('\\','')
			//pedido.foto_laudo[i].foto = pedido.foto_laudo[i].foto.replaceAll('/','\\')
		}
		
		pedido.lista_status = await Status.findAll({ where: {situacao:'True',visivel_cliente_online:'S'}, order: [['ordem', 'asc']]})

		const pedidoItens = await PedidoItem.findAll({ where: {orcamento: pedido.codigo}})
		
		if(pedidoItens != null){
			pedido.produtos = []
			
			let vinculos = [];
			try {
				const dbProducao = require('../../databases/sq_producao');
				const [result] = await dbProducao.query(
					`SELECT pp.ITEM, pr.PRODUTO
					 FROM ped_prod pp
					 INNER JOIN producoes pr ON pr.CODIGO = pp.PRODUCAO
					 WHERE pp.PEDIDO = ?`,
					{ replacements: [pedido.codigo] }
				);
				vinculos = result;
			} catch (err) {
				console.error("Erro ao obter vinculos de OP para o pedido:", err);
			}

			for(let i = 0; i < pedidoItens.length; i++){
				let prod = pedidoItens[i].dataValues
				delete prod.orcamento
				prod.qtd_separada = prod.qtd_separada !== undefined && prod.qtd_separada !== null ? prod.qtd_separada : (pedidoItens[i].QTDE_SEPARADA || 0);
				prod.qtd_faturada = prod.qtd_faturada !== undefined && prod.qtd_faturada !== null ? prod.qtd_faturada : (pedidoItens[i].QTDE_FATURADA || 0);
				const produtoInst = await Produto.findOne({ where: { codigo: pedidoItens[i].produto, ativo: 'S' }})
				if(produtoInst){
					prod.produto = produtoInst.toJSON();
					prod.produto.marca_nome = '';
					if (produtoInst.marca_id && produtoInst.marca_id > 0) {
						const marcaObj = await Marca.findOne({ where: { codigo: produtoInst.marca_id } });
						if (marcaObj) {
							prod.produto.marca_nome = marcaObj.descricao;
						}
					}
					// ped_prod.ITEM = pro_orca.SEQUENCIA (desktop e serviço services/ppcp/ordem_producao.js); OPs antigas do
					// Gerador de OPs gravaram o código do item (pro_orca.CODIGO), também aceito
					const temOp = vinculos.some(v =>
						(v.ITEM !== null && String(v.ITEM) === String(pedidoItens[i].sequencia)) ||
						(v.ITEM !== null && String(v.ITEM) === String(pedidoItens[i].codigo)) ||
						(v.ITEM === null && String(v.PRODUTO) === String(pedidoItens[i].produto))
					);
					prod.tem_op = temOp;
					pedido.produtos.push(prod)
				}
			}
		}

		const pedidoItemServicos = await PedidoItemServico.findAll({ where: {orcamento: pedido.codigo}})
		
		if(pedidoItemServicos != null){
			pedido.servicos = []
			for(let i = 0; i < pedidoItemServicos.length; i++){
				let serv = pedidoItemServicos[i].dataValues
				
				delete serv.orcamento
				serv.servico = await Servico.findOne({ where: { codigo: pedidoItemServicos[i].servico, ativo: 'S' }})
				
				if(serv.servico){
					pedido.servicos.push(serv)
				}
			}
		}

		const cliente = await Cliente.findOne({ where: {codigo: pedido.cliente}})
		if(cliente != null){
			pedido.cliente = cliente.dataValues
		}
		
		const logStatus = await LogStatus.findAll({ where: { orcamento: pedido.codigo }, order: [['codigo', 'desc']]})
		if(logStatus != null){
			pedido.logStatus = []
			for(let i = 0; i < logStatus.length; i++){
				let st = logStatus[i].dataValues
				st.status = await Status.findOne({ where: { codigo: st.id_status }})
				pedido.logStatus.push(st)
			}
		}

        if (pedido.caminho_fotos) {
            try {
                pedido.caminho_fotos = JSON.parse(pedido.caminho_fotos);
            } catch (error) {
                console.error("Erro ao converter caminho_fotos:", error);
                pedido.caminho_fotos = [];
            }
        }
		
		if(pedido.per_desconto_produto==null){pedido.per_desconto_produto=0}
		if(pedido.per_desconto_servico==null){pedido.per_desconto_servico=0}
	}else{
		pedido = Pedido.build()
	}
	
	return pedido
}

module.exports.create = async function(pedido) {
	try{
		let data = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
		let hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" });

		let dataUS = helper.dateBRToUS(data);

		pedido.data_cadastro = dataUS;
		pedido.hora_cadastro = hora;
		pedido.data_inicio = dataUS;
		pedido.hora_inicio = hora;
		pedido.data_pedido = '0000-00-00'
		pedido.hora_pedido = '00:00:00'
		pedido.data_aprov = '0000-00-00'
		pedido.hora_aprov = '00:00:00'

		if (pedido.situacao == "AI") {
			pedido.data_pedido = dataUS;
			pedido.hora_pedido = hora;
			pedido.data_aprov = dataUS;
			pedido.hora_aprov = hora;
        }
		
		delete pedido.codigo

		if (pedido.filial_id !== undefined && pedido.filial === undefined) {
			pedido.filial = pedido.filial_id;
		}

		if(pedido.data_cancelamento == undefined){ pedido.data_cancelamento = '0001-01-01' }
		if(pedido.previsao_entrega == ''){ pedido.previsao_entrega = '0001-01-01' }
		if(pedido.data_pedido == null){ pedido.data_pedido = '0001-01-01' }
		if(pedido.hora_pedido == null){ pedido.hora_pedido = '00:00:00' }
		if(pedido.data_aprov == null){ pedido.data_aprov = '0001-01-01' }
		if(pedido.hora_aprov == null){ pedido.hora_aprov = '00:00:00' }
		if(pedido.tipo_pedido_id == undefined){ pedido.tipo_pedido_id = 0 }
		if(pedido.lig_id_usuario == undefined){ throw new Error('lig_id_usuario iválido') }
		if(pedido.centro_custo_id == ''){ pedido.centro_custo_id = 0 }
		if(pedido.intermediador_marketplace_id == ''){ pedido.intermediador_marketplace_id = 0 }
		if(pedido.intermediador_pagamento_id == ''){ pedido.intermediador_pagamento_id = 0 }
		if(pedido.transportadora_id == ''){ pedido.transportadora_id = 0 }
		if(pedido.serie_id == undefined){ pedido.serie_id = 0 }
		if(pedido.quantidade == ''){ pedido.quantidade = 0 }
		if(pedido.tabela_id == ''){ pedido.tabela_id = null }
		if(pedido.quantidade_fiscal == ''){ pedido.quantidade_fiscal = 0 }
		if(pedido.valor_frete == ''){ pedido.valor_frete = 0 }
		if(pedido.valor_seguro == ''){ pedido.valor_seguro = 0 }
		if(pedido.total_servico == null){ pedido.total_servico = 0 }
		if(pedido.pis_subtr == null){ pedido.pis_subtr = 0 }
		if(pedido.confins_subtr == null){ pedido.confins_subtr = 0 }
		if(pedido.placa_veiculo != ''){
			pedido.veiculo = 1
		}else{
			pedido.veiculo = 0
		}
		if(pedido.data_termino == ''){ pedido.data_termino = '0001-01-01' }
		if(pedido.hora_termino == ''){ pedido.hora_termino = '00:00:00' }
		if (pedido.cod_prod_os === '' || pedido.cod_prod_os === null || pedido.cod_prod_os === undefined){ pedido.cod_prod_os = 0}

		pedido.logradouro = pedido.logradouro ?? "";
		pedido.numero = pedido.numero ?? "";
		pedido.complemento = pedido.complemento ?? "";
		pedido.bairro = pedido.bairro ?? "";
		pedido.cidade = pedido.cidade ?? "";
		pedido.estado = pedido.estado ?? "";
		pedido.cep = pedido.cep ?? "";
		pedido.codigo_ibge = pedido.codigo_ibge ?? "";

		if (pedido.id_projeto == null) { pedido.id_projeto = 0 }
		if (pedido.data_entrega == null) { pedido.data_entrega = "0000-00-00" }
		
		const pedidoSalvo = await Pedido.create(pedido)
		pedido.codigo = pedidoSalvo.codigo
		
		await pedidoItem(pedido)
		await pedidoItemServico(pedido)
		await pedidoParcela(pedido)

		return await this.details(pedidoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(pedido) {
	try{
		const foundItem = await Pedido.findOne({ where: { codigo: pedido.codigo } });
		
		if (!foundItem) {
			throw `Pedido não encontrado.`
		}

		if (pedido.situacao == "AI") {
		 	let datetime = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }).split(' ')
		 	let data = helper.dateBRToUS(datetime[0]);
		 	let hora = datetime[1];
		 	pedido.data_pedido = data
		 	pedido.hora_pedido = hora
		 	pedido.data_aprov = data
		 	pedido.hora_aprov = hora
		}
		
		// Atualização parcial (ex.: só o status pela listagem): os padrões abaixo só valem para os campos enviados,
		// senão zeravam tipo de pedido, série, veículo e data de cancelamento gravados.
		const enviado = (campo) => Object.prototype.hasOwnProperty.call(pedido, campo);
		if(enviado('data_cancelamento') && pedido.data_cancelamento == null){ pedido.data_cancelamento = '0001-01-01' }
		
		if (pedido.filial_id !== undefined && pedido.filial === undefined) {
			pedido.filial = pedido.filial_id;
		}

		if(enviado('tipo_pedido_id') && pedido.tipo_pedido_id == undefined){ pedido.tipo_pedido_id = 0 }
		//if(pedido.lig_id_usuario == null){ throw 'lig_id_usuario iválido' }
		if(pedido.centro_custo_id == ''){ pedido.centro_custo_id = 0 }
		if(pedido.intermediador_marketplace_id == ''){ pedido.intermediador_marketplace_id = 0 }
		if(pedido.intermediador_pagamento_id == ''){ pedido.intermediador_pagamento_id = 0 }
		if(pedido.transportadora_id == ''){ pedido.transportadora_id = 0 }
		if(enviado('serie_id') && pedido.serie_id == undefined){ pedido.serie_id = 0 }
		if(pedido.quantidade == ''){ pedido.quantidade = 0 }
		if(pedido.quantidade_fiscal == ''){ pedido.quantidade_fiscal = 0 }
		if(pedido.valor_frete == ''){ pedido.valor_frete = 0 }
		if(pedido.valor_seguro == ''){ pedido.valor_seguro = 0 }
		if(enviado('placa_veiculo')){
			pedido.veiculo = pedido.placa_veiculo ? 1 : 0
		}
		if(pedido.status == ''){ pedido.status = 0 }
		
		return await foundItem.update(pedido)
			.then(async result => {
				await pedidoItem(pedido)
				await pedidoItemServico(pedido)
				await pedidoParcela(pedido)
				
				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	}catch(erro){
		throw erro
	}
}

module.exports.delete = async function(ids) {
	try{
		await Pedido.destroy({ where: { codigo: { [Op.in]: ids } }})
			.then(result => {
				return result
			})
			.catch(err => {
				throw err
			})
	}catch(erro){
		throw erro
	}
}

module.exports.nota = async function(params) {
	let pedido = await Pedido.findOne({ where: { codigo: params.codigo }});
	pedido = pedido.dataValues

	pedido.filial = await Empresa.findOne({ where: { codigo: pedido.filial_id, ativo: 'S' }})
	
	let notas = await NotaFiscal.findAll({ where: {pedido: pedido.codigo}})
	for(let i = 0; i < notas.length; i++){
		let nota = notas[i].dataValues
		let rastreamento = await Rastreamento.findAll({ where: {cod_nf: nota.codigo}})
		nota.rastreamento = rastreamento
		notas[i] = nota
	}
	pedido.notas = notas

	let parcelas = await Parcela.findAll({where: {orcamento: pedido.codigo}, order: [['parcela', 'asc']]})
	for(let i = 0; i < parcelas.length; i++){
		parcelas[i] = parcelas[i].dataValues

		let ct_receb = await ContasReceber.findOne({where: {parcela_id: parcelas[i].codigo}})
		if(ct_receb != null){
			ct_receb = ct_receb.dataValues

			parcelas[i].desconto = ct_receb.desconto
			parcelas[i].juros = ct_receb.juros
			parcelas[i].acrescimo = ct_receb.acrescimo
			parcelas[i].valor_pago = ct_receb.valor_pago
			parcelas[i].pagamento = ct_receb.data_pagamento
		}else{
			parcelas[i].desconto = 0
			parcelas[i].juros = 0
			parcelas[i].acrescimo = 0
			parcelas[i].valor_pago = 0
			parcelas[i].pagamento = ''
		}
	}
	pedido.parcelas = parcelas

	
	return pedido
}

module.exports.produtosCliente = async function(cliente) {
	try{
		return await listaProdutos([cliente])
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.produtosRede = async function(cliente) {
	try{
		const clie = await Cliente.findOne({ where: { codigo: cliente } })
		if (clie.rede_grupo_id == 0) {
			return false;
        }
		let id_clientes = []
		
		const clientes = await Cliente.findAll({ where: { rede_grupo: clie.rede_grupo_id } })
		
		for(let i = 0; i < clientes.length; i++){
			id_clientes.push(clientes[i].codigo)
		}
		return await listaProdutos(id_clientes)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.servicosCliente = async function(cliente){
	let id_pedidos = []
	const pedidos = await Pedido.findAll({ 
		where: { cliente },
		order: [['data_cadastro', 'DESC']],
		attributes: ['codigo', 'data_cadastro']
	})
	for(let i = 0; i < pedidos.length; i++){
		id_pedidos.push(pedidos[i].codigo)
	}

	let id_servicos = []
	let itens = await PedidoItemServico.findAll({ 
		where: { orcamento: id_pedidos },
		order: [['orcamento', 'DESC']],
		attributes: ['orcamento', 'servico','quantidade']
	})
	for(let i = 0; i < itens.length; i++){
		if(!id_servicos.includes(itens[i].servico)){
			id_servicos.push(itens[i].servico)
		}
	}

	let servicos = await Servico.findAll({ 
		where: { codigo: id_servicos },
		order: [['codigo', 'DESC']],
		attributes: ['codigo', 'aplicacao', 'data_cadastro', 'ativo']
	})

	let lista = []
	for (let p = 0; p < pedidos.length; p++){
		for (let i = 0; i < itens.length; i++){
			if (pedidos[p].codigo == itens[i].orcamento) {

				for(let s = 0; s < servicos.length; s++){
					if (itens[i].servico == servicos[s].codigo) {
						if (!InList(servicos[s].codigo, lista)) {
							lista.push({
								codigo: servicos[s].codigo,
								descricao: servicos[s].aplicacao,
								pedido: pedidos[p].codigo,
								data: pedidos[p].data_cadastro,
								quantidade: itens[i].quantidade
							})
							break
						}
					}
				}
				break
			}
		}
	}
	
	return lista
}

module.exports.find = async (params) => {
	let pedido = await Pedido.findOne({where: {codigo: params.id}})
	if(pedido != null){
		pedido = pedido.dataValues
		pedido.cliente = await Cliente.findOne({where: {codigo: pedido.cliente_id}})
		
		pedido.cliente = pedido.cliente.dataValues
		if(pedido.cliente.doc.replaceAll('.','').replaceAll('-','').replaceAll('/','') == params.doc.replaceAll('.','').replaceAll('-','').replaceAll('/','')){
			let token = await PedidoSaxWeb.findOne({ where: {pedido_id: pedido.codigo }})
			if(token != null){
				token = token.dataValues
				return {success: true, id: token.hash}
			}
		}
	}

	return {success: false, message: "Pedido não encontrado"}
}

module.exports.enviar_email = async function (params) {
	if (!params.codigo) {
		return { status: false, mensagem: 'Pedido não informado.' }
	}

	const pedido = await this.details(params)
	
	if (pedido)
	{
		if (!params.email || params.email == '') {
			params.email = pedido.cliente.email
		}

		// Enviar email
		const transporter = nodemailer.createTransport({
			host: bancoEmpresa.config('MAIL_HOST'),
			port: bancoEmpresa.config('MAIL_PORT'),
			secure: bancoEmpresa.config('MAIL_SECURE'),
			auth: {
				user: bancoEmpresa.config('MAIL_USER'),
				pass: bancoEmpresa.config('MAIL_PASS'),
			}
		});
		
		var mailOptions = {
			from: bancoEmpresa.config('MAIL_FROM'),
			to: params.email,
			subject: 'Detalhes do pedido ' + pedido.codigo,
			//text: 'That was easy!'
			html: TemplateEmails.pedido_detalhes(pedido, bancoEmpresa.config('MAIL_STORE'))
		};
		
		try {
			await transporter.sendMail(mailOptions);
			return { status: true, mensagem: 'E-mail enviado com sucesso' };
		} catch (error) {
			return { status: false, mensagem: 'Falha ao enviar o e-mail: ' + error.message };
		}
	}
	else
	{
		return { status: false, mensagem: 'Pedido não encontrado' };
	}
}

function InList(value, list){
	for(let i = 0; i < list.length; i++){
		if(list[i].codigo == value){
			return true
		}
	}

	return false
}

async function listaProdutos(id_clientes){
	let id_pedidos = []
	const pedidos = await Pedido.findAll({ 
		where: { cliente: {[Op.in]: id_clientes }},
		order: [['data_cadastro', 'DESC']],
		attributes: ['codigo', 'data_cadastro', 'vendedor_id']
	})
	for(let i = 0; i < pedidos.length; i++){
		pedidos[i].vendedor = await Vendedor.findOne({
			where: { codigo: pedidos[i].vendedor_id},
			attributes: ['codigo', 'nome']
		})
		id_pedidos.push(pedidos[i].codigo)
	}

	let id_produtos = []
	let itens = await PedidoItem.findAll({ 
		where: { orcamento: id_pedidos },
		order: [['orcamento', 'DESC']],
		attributes: ['orcamento', 'produto', 'quantidade']
	})
	
	for(let i = 0; i < itens.length; i++){
		if(!id_produtos.includes(itens[i].produto)){
			id_produtos.push(itens[i].produto)
		}
	}

	let produtos = await Produto.findAll({ where: 
		{ codigo: id_produtos },
		order: [['codigo', 'DESC']],
		attributes: ['codigo', 'descricao', 'data_cadastro','ativo']
	})


	let lista = []
	for(let p = 0; p < pedidos.length; p++){
		for(let i = 0; i < itens.length; i++){
			if(pedidos[p].codigo == itens[i].orcamento){
				for(let r = 0; r < produtos.length; r++){
					if(itens[i].produto == produtos[r].codigo){
						if(!InList(produtos[r].codigo, lista)){
							lista.push({
								codigo: produtos[r].codigo,
								descricao: produtos[r].descricao,
								pedido: pedidos[p].codigo,
								data: pedidos[p].data_cadastro,
								quantidade: itens[i].quantidade,
								vendedor: pedidos[p].vendedor,
							})
						}
						break
					}
				}
				break
			}
		}
	}

	return lista
}

module.exports.controlePedidos = async function(params) {
    var where = [];

    const parseDate = (str, endOfDay = false) => {
        if (!str) return null;
        let date = new Date(str);
        if (endOfDay) {
            date.setHours(23, 59, 59, 999);
        } else {
            date.setHours(0, 0, 0, 0);
        }
        return date;
    };

	const isSupervisor = (params.user && params.user.supervisor && params.user.supervisor.toString().trim().toUpperCase() === 'S');
	const permissao = isSupervisor || await helper.verificarPermissao('017.13', params.user.id);
	if (!isSupervisor && !permissao){
        where.push({ [Op.and]: { vendedor: params.user.id }});
    }

    // Filtra por data
    const dataInicio = parseDate(params.data_inicio);
    const dataFim = parseDate(params.data_fim, true);

    if (dataInicio && dataFim) {
        where.push({
            data_cadastro: {
                [Op.between]: [dataInicio, dataFim]
            }
        });
    } else if (dataInicio) {
        where.push({
            data_cadastro: {
                [Op.gte]: dataInicio
            }
        });
    } else if (dataFim) {
        where.push({
            data_cadastro: {
                [Op.lte]: dataFim
            }
        });
    }

    // Filtra por filial_id, se existir
    if (params.filial_id) {
        where.push({ FILIAL: params.filial_id });
    }

    // Filtra por id_projeto, se existir
    if (params.id_projeto) {
        where.push({ id_projeto: params.id_projeto });
    }

    // Busca pedidos com os filtros aplicados
    const pedidos = await Pedido.findAll(helper.criaCondicaoLista(params, where));

    let lista_pedidos = [];

    for (let i = 0; i < pedidos.length; i++) {
        let pedido = pedidos[i].dataValues;

        pedido.filial_id = await Empresa.findOne({ where: { codigo: pedido.filial_id } });
        pedido.cliente = await Cliente.findOne({ where: { codigo: pedido.cliente_id } });
        pedido.vendedor = await Vendedor.findOne({ where: { codigo: pedido.vendedor_id } });

        const id_projeto = await Projeto.findOne({ where: { id_projeto: pedido.id_projeto } });
        if (id_projeto) {
            pedido.id_projeto = id_projeto.dataValues;
        }

        const notas = await NotaFiscal.findAll({ where: { pedido: pedido.codigo } });
        for (let j = 0; j < notas.length; j++) {
            let nota = notas[j].dataValues;
            let rastreamento = await Rastreamento.findAll({ where: { cod_nf: nota.codigo } });
            nota.rastreamento = rastreamento;
            notas[j] = nota;
        }
        pedido.notas = notas;

        pedido.token = await PedidoSaxWeb.findOne({ where: { pedido_id: pedido.codigo } });
        lista_pedidos.push(pedido);
    }

    lista_pedidos.total = await Pedido.count(helper.criaCondicaoLista(params, where));

    return lista_pedidos;
}

/*
<<<<<<< HEAD
 * Cálculo de impostos pelo serviço do SAX desktop (POST /sax/imposto). Mantido como está; quem chama é `imposto`, que escolhe o motor da
 * empresa (IMPOSTOS_MOTOR = delphi | comparar | node; padrão delphi). Plano: docs/plano_calculo_impostos.md.
 */
async function impostoDelphi(params) {
=======
 * POST /pedido/imposto (formato antigo do cálculo de impostos do pedido; contrato em docs/fiscal/07_endpoint.md, seção 4).
 * Padrão: serviço de tributação da API (services/fiscal/tributacao, o mesmo do POST /fiscal/impostos) com a resposta no
 * formato do Delphi. Saída de emergência, desligada por padrão: IMPOSTO_DELPHI=S no .env (ou EMPRESA_<PREFIXO>_IMPOSTO_DELPHI)
 * volta a repassar ao ServiceAPI Delphi (/sax/imposto) como antes (impostoDelphi abaixo).
 */
module.exports.imposto = async function (params, opcoes = {}) {
    if (String(bancoEmpresa.config('IMPOSTO_DELPHI') || '').trim().toUpperCase() === 'S') {
        // Decisão 21 da etapa 6: registrar cada uso da saída de emergência (a remoção espera 30 dias sem nenhum)
        console.warn(`[pedido/imposto] IMPOSTO_DELPHI=S: cálculo repassado ao ServiceAPI Delphi (empresa ${bancoEmpresa.prefixo()}, ${new Date().toISOString()})`);
        return module.exports.impostoDelphi(params);
    }
    const tributacao = require('../fiscal/tributacao');
    return tributacao.pedidoAntigo.calcular(params, { req: opcoes.req || null });
}

/** Repasse ao ServiceAPI Delphi (/sax/imposto), como era até a etapa 5 do serviço de tributação. */
module.exports.impostoDelphi = async function (params) {
>>>>>>> f9868fbb11b84258910a95cab81ab9f61e32082d

    // Valida dados obrigatórios
    if (!params.filial_id) {
        console.error('❌ [pedido/imposto] Erro: filial_id não informado');
        throw new Error('filial_id é obrigatório');
    }
    
    const cliente_fornecedor_id = params.cliente_id || params.fornecedor_id;
    if (!cliente_fornecedor_id) {
        console.error('❌ [pedido/imposto] Erro: cliente_id ou fornecedor_id não informado');
        throw new Error('cliente_id ou fornecedor_id é obrigatório');
    }
    
    if (!params.produtos || params.produtos.length === 0) {
        console.error('❌ [pedido/imposto] Erro: nenhum produto informado');
        throw new Error('Pelo menos um produto deve ser informado');
    }

    // Registra log detalhado dos produtos
    if (params.produtos && params.produtos.length > 0) {
        params.produtos.forEach((produto, index) => {
            console.log(`[pedido/imposto] Produto ${index + 1}:`, {
                sequencia: produto.sequencia,
                produto_id: produto.produto_id,
                quantidade: produto.quantidade,
                valor_unitario: produto.valor_unitario,
                desconto: produto.desconto,
                valor_frete: produto.valor_frete,
                outras_despesas: produto.outras_despesas,
                valor_total_liquido: produto.valor_total_liquido,
                seguro: produto.seguro
            });
        });
    }

    const url = "http://" + bancoEmpresa.config('API_HOST') + ":" + bancoEmpresa.config('API_PORT') + '/sax/imposto?token=' + bancoEmpresa.config('API_TOKEN');
    

    if (!bancoEmpresa.config('API_HOST') || !bancoEmpresa.config('API_PORT') || !bancoEmpresa.config('API_TOKEN')) {
        console.error('❌ [pedido/imposto] Erro: Variáveis de ambiente não configuradas corretamente');
        throw new Error('Configuração da API de impostos incompleta');
    }

    // Prepara dados para envio ao serviço de impostos
    const dataToSend = {
        ...params,
        cliente_id: cliente_fornecedor_id,
        valor_frete_total: params.valor_frete_total || 0,
        valor_seguro_total: params.valor_seguro_total || 0
    };

    try {
        // Sem resposta do SAX desktop em 20 s, desiste (a tela avisa para conferir os impostos)
        const response = await fetch(url, {
            method: 'POST', 
            signal: AbortSignal.timeout(20000),
            headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Headers': "Origin, X-Request-Width, Content-Type, Accept",
            },
            body: JSON.stringify(dataToSend) 
        });
        
        
        if (!response.ok) {
            console.error('❌ [pedido/imposto] Erro HTTP:', {
                status: response.status,
                statusText: response.statusText,
                url: url
            });
            
            // Tentar ler o corpo da resposta mesmo em caso de erro
            let errorBody = '';
            try {
                errorBody = await response.text();
                console.error('❌ [pedido/imposto] Corpo da resposta de erro:', errorBody);
            } catch (e) {
                console.error('❌ [pedido/imposto] Não foi possível ler o corpo da resposta de erro:', e.message);
            }
            
            throw new Error(`Erro na API de impostos: ${response.status} ${response.statusText} - ${errorBody}`);
        }

        const responseData = await response.json(); 
        
        // Verificar se a resposta contém dados válidos
        if (!responseData) {
            console.error('❌ [pedido/imposto] Resposta da API vazia ou inválida');
            throw new Error('Resposta da API de impostos inválida');
        }
        
        // Verificar se há erro na resposta
        if (responseData.erro) {
            console.error('❌ [pedido/imposto] Erro na resposta da API:', responseData.erro);
            throw new Error(`Erro no cálculo de impostos: ${responseData.erro}`);
        }
        
        return responseData;
    } catch (error) {
        console.error('❌ [pedido/imposto] Erro durante a requisição:');
        console.error('❌ [pedido/imposto] Mensagem:', error.message);
        console.error('❌ [pedido/imposto] Stack trace:', error.stack);
        console.error('❌ [pedido/imposto] Tipo do erro:', typeof error);
        
        // Log adicional baseado no tipo de erro
        if (error.code) {
            console.error('❌ [pedido/imposto] Código do erro:', error.code);
        }
        
        if (error.name === 'FetchError') {
            console.error('❌ [pedido/imposto] Erro de conexão com a API');
            console.error('❌ [pedido/imposto] Verifique se o serviço SAX está rodando em:', url);
        }
        
        // Re-throw com mensagem mais informativa
        throw new Error(`Falha ao calcular impostos: ${error.message}`);
    }
}


/**
 * Cálculo de impostos de um documento (pedido, orçamento, nota). Escolhe o motor da empresa:
 *   delphi (padrão) -> serviço do SAX desktop, como sempre;
 *   comparar        -> o desktop responde e o Node calcula em segundo plano (diferenças em logs/impostos_comparar.log);
 *   node            -> só a CalculadoraImpostos.
 * Ver services/impostos/motor.js e docs/plano_calculo_impostos.md.
 */
module.exports.imposto = async function (params) {
    const { motor } = require('../impostos');
    return motor.calcular(params, impostoDelphi);
};
