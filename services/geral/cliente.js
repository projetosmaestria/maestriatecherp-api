const Sequelize = require('sequelize');
const Op = Sequelize.Op;
const Cliente = require('../../models/geral/cliente');
const ClienteTiposRecebimento = require('../../models/geral/cliente_tipos_recebimento');
const ClienteFormaPagamento = require('../../models/geral/cliente_formas_pagamento');
const ClienteSubregiao = require('../../models/geral/cliente_subregiao');
const ClienteContato = require('../../models/geral/cliente_contato');
const RedeGrupo = require('../../models/geral/rede_grupo');
const Vendedor = require('../../models/vendas/colaborador');
const Setor = require('../../models/compra/setor');
const TabelaPreco = require('../../models/financeiro/tabela_preco');
const TabelaPrecoCliente = require('../../models/financeiro/tabela_preco_cliente');
const Fornecedor = require("../../models/compra/fornecedor")
const FormaPagamento = require("../../models/financeiro/forma_pagamento")
const TipoRecebimento = require("../../models/financeiro/tipo_recebimento")
const helper = require('../../utils/helper.util');

const ORDENACOES = ['codigo', 'nome', 'apelido', 'doc', 'cidade', 'estado', 'data_cadastro', 'ativo', 'vendedor_id'];

async function TabelaPrecos(codigo){
	let ids = []
	let tClie = []
	const tabsClie = await TabelaPrecoCliente.findAll({where: {cliente: codigo}})
	for(let i = 0; i < tabsClie.length; i++){
		let t = tabsClie[i].dataValues
		tClie.push(t)
		ids.push(t.tabela)
	}

	let tabelas = []
	if(ids.length > 0){
		tabelas = await TabelaPreco.findAll({ where: { codigo: { [Op.in]: ids }, ativo: 'S' }});
		for(let x = 0; x < tabelas.length; x++){
			for(let y = 0; y < tClie.length; y++){
				if(tabelas[x].codigo == tClie[y].tabela){
					tabelas[x].padrao = tClie[y].padrao
					break
				}
			}
		}
	}

	return tabelas
}

async function Subregioes(cliente) {
	if (!Array.isArray(cliente.subregioes)) return
	let subregioes = await ClienteSubregiao.findAll({ where: { cliente_id: cliente.codigo }})
	
	// remove subregiões antigas
	if (subregioes)
	{
		for(let x = 0; x < subregioes.length; x++)
		{
			let subregiao = subregioes[x].dataValues
			let encontrou = false
			for(let y = 0; y < cliente.subregioes.length; y++)
			{
				let subregiao_forn = cliente.subregioes[y]

				if( subregiao.subregiao_id == subregiao_forn.subregiao_id )
				{
					encontrou = true
					break;
				}
			}

			if(!encontrou)
				await ClienteSubregiao.destroy({ where: { codigo: subregiao.codigo } })
			
		}
	}
	
	// insere novas
	if(cliente.subregioes)
		for(let i = 0; i < cliente.subregioes.length; i++)
		{
			let subregiao_forn = cliente.subregioes[i]
			subregiao_forn.cliente_id = cliente.codigo
			
			if(! await ClienteSubregiao.findOne({ where: {
				cliente_id: subregiao_forn.cliente_id,
				subregiao_id: subregiao_forn.subregiao_id
			}}))
			{
				await ClienteSubregiao.create(subregiao_forn)
			}
		}
}

async function Contato(cliente) {
	if (!Array.isArray(cliente.contatos)) return
	let contatos = await ClienteContato.findAll({ where: { cliente_id: cliente.codigo }})
	
	// remove contatos antigas
	if (contatos)
	{
		for(let x = 0; x < contatos.length; x++)
		{
			let contato = contatos[x].dataValues
			let encontrou = false
			for(let y = 0; y < cliente.contatos.length; y++)
			{
				let contato_forn = cliente.contatos[y]

				if( contato.codigo == contato_forn.codigo )
				{
					encontrou = true
					break;
				}
			}

			if(!encontrou)
				await ClienteContato.destroy({ where: { codigo: contato.codigo } })
			
		}
	}
	
	// insere novas
	if(cliente.contatos)
		for(let i = 0; i < cliente.contatos.length; i++)
		{
			let contato_forn = cliente.contatos[i]
			contato_forn.cliente_id = cliente.codigo
			
			// Contato novo ainda não tem código (antes a busca por código indefinido quebrava o cadastro)
			let contato = contato_forn.codigo ? await ClienteContato.findOne({ where: {
				cliente_id: contato_forn.cliente_id,
				codigo: contato_forn.codigo
			}}) : null
			
			if(contato)
			{
				// Grava só o que mudou (inclui ramal, fax, nascimento, comprador, receber catálogo e ativo)
				const campos = ['nome', 'telefone', 'email', 'celular', 'setor', 'observacoes', 'ramal', 'fax', 'data_nasc', 'comprador', 'receber_catalogo', 'ativo']
				if (campos.some((c) => contato_forn[c] !== undefined && String(contato[c] ?? '') !== String(contato_forn[c] ?? '')))
					await contato.update(contato_forn)
			}
			else {
				// (cliente, sequência) é única: o contato novo entra na próxima sequência do cliente
				contato_forn.sequencia = ((await ClienteContato.max('sequencia', { where: { cliente_id: contato_forn.cliente_id } })) || 0) + 1
				await ClienteContato.create(contato_forn)
			}

		}
}

module.exports.list = async function(params) {
	var where = [];

	const isVendedor = (params.user.tipo && params.user.tipo.trim().toUpperCase() === 'V');
	const isSupervisor = (params.user.supervisor && params.user.supervisor.trim().toUpperCase() === 'S');
	
	// Define acesso completo se não for vendedor, se for supervisor ou se possuir a permissão 001.18
	const hasFullAccess = !isVendedor || isSupervisor || await helper.verificarPermissao('001.18', params.user.id);

	// Decodifica a chave primária do vendedor se informada na requisição
	let vendedorId = params.vendedor_id ? helper.verificarDecodificarPk(params.vendedor_id) : null;

	let vendedorIdStr = vendedorId ? String(vendedorId).trim() : '';
	let userIdStr = params.user.id ? String(params.user.id).trim() : '';

	if (hasFullAccess) {
		// Se possuir acesso completo, só restringe a busca a um vendedor específico se for diferente de si mesmo
		if (vendedorIdStr && vendedorIdStr !== userIdStr) {
			where.push({ vendedor: vendedorId });
		}
		if (params.vendedores && params.vendedores !== '-1') {
			const arrayVendedores = params.vendedores.split(',').map(v => parseInt(helper.verificarDecodificarPk(v.trim()), 10)).filter(v => !isNaN(v));
			if (arrayVendedores.length > 0) {
				where.push({ vendedor: { [Op.in]: arrayVendedores } });
			}
		}
	} else {
		// Se for vendedor comum, valida permissão e restringe aos clientes vinculados ao seu ID
		const canView = await helper.verificarPermissao('001.01', params.user.id);
		if (!canView) {
			let lista_clientes = []
			lista_clientes.total = 0
			return lista_clientes
		}

		where.push({ vendedor: params.user.id });
	}

	// Só os clientes do próprio usuário, mesmo com acesso aos dos outros vendedores
	if (hasFullAccess && String(params.meus) === '1') where.push({ vendedor: params.user.id });

	// CPF/CNPJ ficam gravados com máscara: busca só por dígitos compara ignorando pontuação
	const documentoDigitado = String(params.texto || '').replace(/[.\-\/\s]/g, '');
	if (/^\d{8,14}$/.test(documentoDigitado)) {
		const documentoSemMascara = Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.col('CPF'), '.', ''), '/', ''), '-', '');
		where.push(Sequelize.where(documentoSemMascara, { [Op.like]: `%${documentoDigitado}%` }));
	} else {
		where = helper.tratarBuscaTextoOuCodigo(params.texto, ['codigo', 'nome', 'apelido', 'cpf', 'cidade'], where);
	}
	
	// Nomes das colunas: dentro da lista de condições o Sequelize 5 não traduz o atributo
	if (['F', 'J'].includes(params.tipo)) where.push({ FIS_JUR: params.tipo })
	if (/^[A-Z]{2}$/.test(params.estado || '')) where.push({ ESTADO: params.estado })
	if (params.rede_grupo_id) where.push({ REDE_GRUPO: Number(helper.verificarDecodificarPk(params.rede_grupo_id)) || 0 })
	// Filtro avançado já compilado pelo controller (catálogo em controllers/geral/cliente_filtros.js)
	// Dentro de Op.and: um literal sozinho na lista seria lido como a sintaxe antiga [sql, replacements]
	if (params.avancado_sql) where.push({ [Op.and]: Sequelize.literal(params.avancado_sql) })
	if (params.somente_total) {
		helper.criaCondicaoLista(params, where)
		const total = []
		total.total = await Cliente.count({ where })
		return total
	}
	// Ordenação só por campos conhecidos (campo inválido gerava erro de SQL) ou por uma coluna escolhida na grid
	const extras = Array.isArray(params.colunas_extra) ? params.colunas_extra : []
	let ordemExtra = null
	try {
		const pedida = typeof params.ordem === 'string' ? JSON.parse(params.ordem || '[]')[0] : (params.ordem || [])[0]
		ordemExtra = pedida && extras.find(([, apelido]) => apelido === `col_${pedida.campo}`)
		if (ordemExtra) ordemExtra = [Sequelize.literal(`\`${ordemExtra[1]}\``), String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC']
		if (pedida && (ordemExtra || !ORDENACOES.includes(pedida.campo))) delete params.ordem
	} catch (e) { delete params.ordem }
	const condicao = helper.criaCondicaoLista(params, where)
	if (extras.length) condicao.attributes = { include: extras.map(([sql, apelido]) => [Sequelize.literal(sql), apelido]) }
	if (ordemExtra) condicao.order = [ordemExtra]
    let clientes = await Cliente.findAll(condicao);
	
	let lista_clientes = []
	for(let i = 0; i < clientes.length; i++){
		lista_clientes.push(clientes[i].dataValues)
	}
	// Nome do vendedor e da rede/grupo (as telas novas mostram; as antigas ignoram)
	const vendedores = [...new Set(lista_clientes.map((c) => c.vendedor_id).filter(Boolean))]
	const redes = [...new Set(lista_clientes.map((c) => c.rede_grupo_id).filter(Boolean))]
	const nomesVend = vendedores.length ? new Map((await Vendedor.findAll({ where: { codigo: { [Op.in]: vendedores } }, attributes: ['codigo', 'nome', 'apelido'], raw: true })).map((v) => [Number(v.codigo), v])) : new Map()
	const nomesRede = redes.length ? new Map((await RedeGrupo.findAll({ where: { codigo: { [Op.in]: redes } }, raw: true })).map((r) => [Number(r.codigo), r.nome])) : new Map()
	lista_clientes.forEach((c) => {
		const v = nomesVend.get(Number(c.vendedor_id))
		c.vendedor_nome = v ? (v.apelido || v.nome) : ''
		c.rede_grupo_nome = nomesRede.get(Number(c.rede_grupo_id)) || ''
	})
	lista_clientes.total = await Cliente.count({ where });

	return lista_clientes
}

module.exports.details = async function(params) {
	// try{
		let cliente = await Cliente.findOne({ where: { codigo: params.codigo }});
		if(cliente != null){
			cliente = cliente.dataValues
			cliente.rede_grupo = await RedeGrupo.findOne({ where: {codigo: cliente.rede_grupo_id}})
			cliente.tabelas = await TabelaPrecos(cliente.codigo)
			cliente.transportadora = await Fornecedor.findOne({ where: { codigo: cliente.transportadora_id, ativo: 'S' }})
			cliente.vendedor = await Vendedor.findOne({ where: {codigo: cliente.vendedor_id, ativo: 'S'}})
			if(cliente.vendedor != null){
				cliente.vendedor = cliente.vendedor.dataValues
				cliente.vendedor.setor_obj = await Setor.findOne({ where: {codigo: cliente.vendedor.setor, ativo: 'S'} })
			}

			//cliente.tipo_recebimento = await TipoRecebimento.findOne({ where: { codigo: cliente.tipo_recebimento_id, ativo: 'S' } })
			cliente.tipo_recebimento = await ClienteTiposRecebimento.findAll({ where: { cliente_id: cliente.codigo }, order: [['sequencia', 'asc']] })
			if (cliente.tipo_recebimento_id != null) {
				cliente.tipo_recebimento_padrao = await TipoRecebimento.findOne({ where: { codigo: cliente.tipo_recebimento_id, ativo: 'S' } })
			} else {
				if (cliente.tipo_recebimento.length > 0) {
					cliente.tipo_recebimento_id = cliente.tipo_recebimento[0].dataValues.tipo_recebimento_id
					cliente.tipo_recebimento_padrao = await TipoRecebimento.findOne({ where: { codigo: cliente.tipo_recebimento[0].dataValues.tipo_recebimento_id, ativo: 'S' } })
				}
			}

			cliente.forma_pagamento = await ClienteFormaPagamento.findAll({ where: { cliente_id: cliente.codigo }, order: [['sequencia', 'asc']] })
			if (cliente.forma_pagamento_id != null) {
				cliente.forma_pagamento_padrao = await FormaPagamento.findOne({ where: { codigo: cliente.forma_pagamento_id, ativo: 'S' } })
			} else {
				if (cliente.forma_pagamento.length > 0) {
					cliente.forma_pagamento_id = cliente.forma_pagamento[0].dataValues.forma_pagamento_id
					cliente.forma_pagamento_padrao = await FormaPagamento.findOne({ where: { codigo: cliente.forma_pagamento[0].dataValues.forma_pagamento_id, ativo: 'S' } })
                }
            }
			/*if (cfp) {
				cliente.forma_pagamento = await FormaPagamento.findOne({ where: { codigo: cfp.forma_pagamento_id, ativo: 'S' } })
			}*/

			cliente.subregioes = await ClienteSubregiao.findAll({ where: {cliente_id: cliente.codigo}})
			cliente.contatos = await ClienteContato.findAll({ where: {cliente_id: cliente.codigo}})
		}
		return cliente
	// }catch(erro){
	// 	throw erro
	// }
}

module.exports.create = async function(cliente) {
	// try{
		// Data local (antes era a data UTC)
		const d = new Date()
		const p = (n) => String(n).padStart(2, '0')
		cliente.data_cadastro = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
		const clienteSalvo = await Cliente.create(cliente)
		
		cliente.codigo = clienteSalvo.codigo
		
		await Subregioes(cliente)
		await Contato(cliente)

		return await this.details(clienteSalvo);
	// }catch(erro){
	// 	throw erro
	// }
}

module.exports.update = async function(cliente) {
	try{
		const foundItem = await Cliente.findOne({ where: { codigo: cliente.codigo } });
		
		if (!foundItem) {
			throw `Cliente ${id} não encontrado.`
		}

		if(cliente.tipo == ''){ cliente.tipo = 'F' }
		if(cliente.ativo == ''){ cliente.ativo = 'S' }
		// Documento vazio mantém o gravado (antes virava "999.999.999-99")
		if(cliente.doc === '' || cliente.doc === null){ delete cliente.doc }
		if(cliente.id_empresa_dest == ''){ cliente.id_empresa_dest = null}
		// Contatos e sub-regiões só quando a lista vem no corpo (antes nunca eram gravados na alteração)
		await Subregioes(cliente)
		await Contato(cliente)
		return await foundItem.update(cliente)
			.then(async result => {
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
	    await Cliente.destroy({ where: { codigo: { [Op.in]: ids } }})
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