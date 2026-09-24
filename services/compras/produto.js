const Op = require('sequelize').Op;
const Produto = require('../../models/compra/produto');
const ProdutoGrupo = require('../../models/compra/produto_grupo');
const ProdutoSubgrupo = require('../../models/compra/produto_subgrupo');
const UnidadeProduto = require('../../models/compra/unidade_produto');
const Marca = require('../../models/compra/marca');
const TabPreco = require('../../models/financeiro/tabela_preco')
const TabPrecoProduto = require('../../models/financeiro/tabela_preco_produto')
const TabelaService = require('../../services/financeiro/tabela_preco')
const helper = require('../../utils/helper.util');
const Fornecedor = require('../../models/compra/fornecedor');
const Categoria = require('../../models/geral/categoria');
const Pedido = require('../../models/vendas/pedido');
const PedidoItem = require('../../models/vendas/pedido_item');
const Setor = require('../../models/compra/setor');
const ProdutoSetor = require('../../models/compra/produto_setor');
const TabelaPrecoCliente = require('../../models/financeiro/tabela_preco_cliente');
const SetorService = require('../../services/compras/setor');
const ProdSetor = require('../../models/compra/produto_setor');

module.exports.listWithStock = async function(params) {
    let setor = params.setor || params.setor_id;
    
    // Busca os produtos normalmente preservando todos os parâmetros
    let produtos = await this.list(params);
    
    // Se foi especificado um setor, busca os estoques
    if (setor) {
        // Obtém os IDs dos produtos
        const produtoIds = produtos.map(p => p.codigo);
        
        // Busca todos os estoques de uma vez
        const estoques = await ProdSetor.findAll({
            where: {
                produto: { [Op.in]: produtoIds },
                setor: setor
            }
        });
        
        // Cria um mapa de estoque por produto
        const estoqueMap = new Map();
        estoques.forEach(e => {
            estoqueMap.set(e.produto, e.estoque);
        });
        
        // Adiciona a informação de estoque a cada produto
        produtos.forEach(p => {
            p.estoque = estoqueMap.get(p.codigo) || 0;
            p.produto_setor = estoques.find(e => e.produto === p.codigo) || null;
            if (p.estoque_real === "-" || typeof p.estoque_real === 'undefined') {
                p.estoque_real = p.estoque;
            }
        });
    }
    
    return produtos;
};

async function AddTabela(produto, params) {
    // Se não houver tabela especificada, usa a padrão
    let tabela_codigo = params?.tabela || null;
    
    let tabela = tabela_codigo 
        ? await TabPreco.findOne({ where: { codigo: tabela_codigo, ativo: 'S' } })
        : await TabPreco.findOne({ where: { ativo: 'S', padrao: 'S' } });

    if (tabela) {
        tabela = tabela.dataValues;
        let t_prod = await TabPrecoProduto.findOne({ 
            where: { 
                tabela: tabela.codigo, 
                produto: produto.codigo 
            } 
        });

        if (t_prod) {
            tabela.produto = t_prod.dataValues;
            delete tabela.produto.codigo;
            delete tabela.produto.tabela;
            delete tabela.produto.produto;
            produto.tabela = tabela;
        }
    }
    return produto;
}

async function Tabelas(codigo){
	let lista = []
	let tabelas = await TabelaService.list({ where: { ativo: 'S' }, ordem: { campo: 'codigo', ordem: 'asc' }})
	
	for(let i = 0; i < tabelas.data.length; i++){
		let tab = await TabPrecoProduto.findOne({ where: { tabela: tabelas.data[i].codigo, produto: codigo }})
		
		if(tab != null){
			tabelas.data[i].tab_prod = tab.dataValues
			tabelas.data[i].clientes = await TabelaPrecoCliente.findAll({ where: { tabela: tabelas.data[i].codigo }})

			lista.push(tabelas.data[i])
		}
	}

	return lista
}

async function UltimaCompra(codigo){
	const ult_compra = await PedidoItem.findAll({where: { produto: codigo}, order: [['codigo', 'desc']], limit: 1})
	if(ult_compra.length > 0){
		return await Pedido.findOne({ where: { codigo: ult_compra[0].dataValues.orcamento }})
	}
	return null
}

async function SetorEstoque(codigo){
	let lista = []
	let setores = await Setor.findAll({ where: { ativo: 'S' }})
	for(let i = 0; i < setores.length; i++){
		setores[i] =  setores[i].dataValues
		let item = await ProdutoSetor.findOne({ where: {setor: setores[i].codigo, produto: codigo}})
		if(item != null){
			setores[i].item = item.dataValues
			lista.push(setores[i])
		}
	}
	return lista
}

module.exports.list = async function(params) {
    var where = [];
    if (typeof params.texto !== 'undefined' && params.texto != '') {
        let txt = String(params.texto).trim();
        const lastChar = txt.slice(-1);
        const codePart = txt.slice(0, -1).trim();

        // Se o texto termina com caractere especial (qualquer pontuação / símbolo não alfanumérico)
        // e possui um código antes (ex: "10.", "10#", "10*", "10-", "10+", "10/", "10,", "10;", etc.),
        // busca EXATAMENTE pelo código sem misturar com outros termos
        if (codePart.length > 0 && /[^a-zA-Z0-9\s]/.test(lastChar)) {
            where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(codePart) } });
        } else {
            where = helper.buscaTexto(txt, ['codigo', 'descricao', 'descr_reduz', 'num_fabricante'], where);
        }
    }

    if (typeof params.tabela !== 'undefined' && params.tabela != '') {
        let ids = []
        let tabs = await TabPrecoProduto.findAll({ where: { tabela: params.tabela } })

        for (let i = 0; i < tabs.length; i++){
            ids.push(tabs[i].dataValues.produto)
        }
        where.push({ [Op.and]: { codigo: { [Op.in]: ids } } })
    }

    let setor = params.setor || params.setor_id;
    let empresa = params.empresa || params.filial;

    if (typeof setor !== 'undefined' && setor != '') {
        let id = []
        let setores = await ProdutoSetor.findAll({ where: { setor: setor }})

        for (let i = 0; i < setores.length; i++) {
            id.push(setores[i].dataValues.produto)
        }
        where.push({ [Op.and]: { codigo: { [Op.in]: id}}})
	}

	if (typeof params.tipos_prod !== 'undefined' && params.tipos_prod !== '') {
		let tipos_prod = Array.isArray(params.tipos_prod)
			? params.tipos_prod
			: (typeof params.tipos_prod === 'string' ? params.tipos_prod.split(",") : [params.tipos_prod]);

		tipos_prod = tipos_prod.filter(t => t !== '' && t !== null && typeof t !== 'undefined');
		if (tipos_prod.length > 0) {
			where.push({ [Op.and]: { tipo: { [Op.in]: tipos_prod } } });
		}
	}
    
    let produtos = await Produto.findAll(helper.criaCondicaoLista(params, where), {include: [{ model: UnidadeProduto }]});
    
    let lista_produtos = []
    for(let i = 0; i < produtos.length; i++){
        let produto = await AddTabela(produtos[i].dataValues, params)
        produto.unid_prod = await UnidadeProduto.findOne({ where: { produto: produto.codigo } })
        
		if ((typeof setor !== 'undefined' && setor != '') &&
			(typeof empresa !== 'undefined' && empresa != '')) {
            try {
			    produto.estoque_real = await SetorService.getEstoqueReal(produto.codigo, setor, empresa);
            } catch (errEstoque) {
                console.error("Erro ao calcular estoque_real para produto " + produto.codigo + ":", errEstoque);
                produto.estoque_real = "-";
            }
		} else {
			produto.estoque_real = "-";
		}
        
        lista_produtos.push(produto)
    }
    lista_produtos.total = await Produto.count({ where });
    
    return lista_produtos
}

module.exports.details = async function(params) {
	try{
		let produto = await Produto.findOne({ where: { codigo: params.codigo }});
		if (produto != null) {
			produto = await AddTabela(produto.dataValues)
			produto.marca = await Marca.findOne({ where: {codigo: produto.marca_id}})
			produto.ult_fornecedor = await Fornecedor.findOne({ where: {codigo: produto.ult_fornecedor_id}})
			produto.grupo = await ProdutoGrupo.findOne({ where: {codigo: produto.grupo_id}})
			produto.subgrupo = await ProdutoSubgrupo.findOne({ where: {codigo: produto.subgrupo_id}})
			produto.categoria = await Categoria.findOne({ where: {codigo: produto.categoria_id}})

			produto.tabelas = await Tabelas(produto.codigo)
			produto.ult_compra = await UltimaCompra(produto.codigo)
			produto.estoque = await SetorEstoque(produto.codigo)
			produto.unidades = await UnidadeProduto.findAll({ where: { produto: produto.codigo } })

			let setor = params.setor || params.setor_id;
			let empresa = params.empresa || params.filial;
			if ((typeof setor !== 'undefined' && setor != '') &&
				(typeof empresa !== 'undefined' && empresa != '')) {
				try {
					produto.estoque_real = await SetorService.getEstoqueReal(produto.codigo, setor, empresa);
				} catch (e) {
					produto.estoque_real = "-";
				}
			}
		}
		
		return produto
	}catch(erro){
		throw erro
	}
}

module.exports.create = async function(produto) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		produto.data_cadastro = data
		produto.data_recad = data
		produto.data_lancamento = data
		produto.aplicacao = (produto.informacao_html != "") ? produto.informacao_html : "";
		produto.subgrupo_id = (produto.subgrupo_id != "") ? produto.subgrupo_id : 0;
		produto.categoria_id = (produto.categoria_id != "") ? produto.categoria_id : 0;
		produto.marca_id = (produto.marca_id != "") ? produto.marca_id : 0;
		produto.projeto = (produto.id_projeto != "") ? produto.id_projeto : 0;
		produto.atividade = (produto.id_atividade != "") ? produto.id_atividade : 0;

		const produtoSalvo = await Produto.create(produto)
		
		produto.codigo = produtoSalvo.codigo
		
		return await this.details(produtoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(produto) {
	try{
		const foundItem = await Produto.findOne({ where: { codigo: produto.codigo } });
		
		if (!foundItem) {
			throw `Produto ${id} não encontrado.`
		}

		return await foundItem.update(produto)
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
	    await Produto.destroy({ where: { codigo: { [Op.in]: ids } }})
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

module.exports.detailsCodbarras = async function (params) {
	try {
		let produto = await Produto.findOne({ where: { num_fabricante: params.codigo } });
		if (produto != null) {
			produto = await AddTabela(produto.dataValues)
			produto.marca = await Marca.findOne({ where: { codigo: produto.marca_id } })
			produto.ult_fornecedor = await Fornecedor.findOne({ where: { codigo: produto.ult_fornecedor_id } })
			produto.grupo = await ProdutoGrupo.findOne({ where: { codigo: produto.grupo_id } })
			produto.subgrupo = await ProdutoSubgrupo.findOne({ where: { codigo: produto.subgrupo_id } })
			produto.categoria = await Categoria.findOne({ where: { codigo: produto.categoria_id } })

			produto.tabelas = await Tabelas(produto.codigo)
			produto.ult_compra = await UltimaCompra(produto.codigo)
			produto.estoque = await SetorEstoque(produto.codigo)
		}

		return produto
	} catch (erro) {
		throw erro
	}
}