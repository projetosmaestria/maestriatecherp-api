const Sequelize = require('sequelize');
const Op = Sequelize.Op;
const Produto = require('../../models/compra/produto');
const ProdutoGrupo = require('../../models/compra/produto_grupo');
const ProdutoSubgrupo = require('../../models/compra/produto_subgrupo');
const UnidadeProduto = require('../../models/compra/unidade_produto');
const unidadesEstoque = require('../estoque/unidades');
const dbPublico = require('../../databases/sq_publico');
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

/** Condição "produto com unidade cujo código de barras é :codigo" (unid_prod.CODIGO_BARRAS), para buscas exatas. */
function porCodigoBarrasUnidade(codigo) {
	const pub = require('../../utils/banco_empresa').banco('publico');
	return { codigo: { [Op.in]: require('sequelize').literal(`(SELECT u.PRODUTO FROM ${pub}.unid_prod u WHERE u.CODIGO_BARRAS = ${Produto.sequelize.escape(String(codigo))})`) } };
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
        // Letra acentuada (ex.: "Maringá") não é pontuação: continua sendo busca por texto
        if (codePart.length > 0 && /[^\p{L}\p{N}\s]/u.test(lastChar)) {
            const codDecod = helper.verificarDecodificarPk(codePart);
            where.push({
                [Op.or]: [
                    { codigo: codDecod },
                    { num_fabricante: codePart },
                    { outro_cod: codePart },
                    { num_original: codePart },
                    // Código de barras de qualquer unidade do produto (caixa, fardo...)
                    porCodigoBarrasUnidade(codePart)
                ]
            });
        } else {
            // Busca marcas correspondentes ao texto para permitir pesquisa por nome da marca
            let marcaIds = [];
            try {
                const marcasEncontradas = await Marca.findAll({
                    attributes: ['codigo'],
                    where: { descricao: { [Op.like]: `%${txt}%` } }
                });
                marcaIds = marcasEncontradas.map(m => m.codigo);
            } catch (errMarca) {
                console.error("Erro ao buscar marcas correspondentes:", errMarca);
            }

            const camposBusca = ['codigo', 'descricao', 'descr_reduz', 'num_fabricante', 'num_original', 'outro_cod'];
            const termos = txt.replaceAll('"', '').split(' ').map(t => t.trim()).filter(t => t.length > 0);
            
            termos.forEach(t => {
                let orConditions = [];
                camposBusca.forEach(campo => {
                    orConditions.push({ [campo]: { [Op.like]: `%${t}%` } });
                });
                // Termo que parece código de barras (só números, 8+ dígitos): também o de qualquer unidade do produto
                if (/^\d{8,}$/.test(t)) orConditions.push(porCodigoBarrasUnidade(t));
                if (marcaIds.length > 0) {
                    // Coluna real (MARCA): com o where em lista o Sequelize 5 não traduz o atributo marca_id
                    orConditions.push({ MARCA: { [Op.in]: marcaIds } });
                }
                where.push({ [Op.or]: orConditions });
            });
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
    
    let produtos = await Produto.findAll(helper.criaCondicaoLista(params, where, "descricao"), {include: [{ model: UnidadeProduto }]});
    
    // Obter marcas dos produtos em lote para performance O(1)
    const marcaIds = [...new Set(produtos.map(p => p.marca_id).filter(id => id && id > 0))];
    const marcas = marcaIds.length > 0 ? await Marca.findAll({ where: { codigo: { [Op.in]: marcaIds } } }) : [];
    const marcaMap = new Map();
    marcas.forEach(m => {
        marcaMap.set(m.codigo, m.dataValues ? m.dataValues.descricao : m.descricao);
    });

    // Obter estoques dos produtos em lote
    const prodCodigos = produtos.map(p => helper.verificarDecodificarPk(p.codigo));
    let estoqueMap = new Map();
    try {
        if (setor) {
            const estoques = await ProdSetor.findAll({
                where: { produto: { [Op.in]: prodCodigos }, setor: setor }
            });
            estoques.forEach(e => {
                estoqueMap.set(Number(e.produto), parseFloat(e.estoque) || 0);
            });
        } else {
            const estoques = await ProdSetor.findAll({
                attributes: ['produto', [Sequelize.fn('SUM', Sequelize.col('ESTOQUE')), 'total_estoque']],
                where: { produto: { [Op.in]: prodCodigos } },
                group: ['produto']
            });
            estoques.forEach(e => {
                estoqueMap.set(Number(e.produto), parseFloat(e.get('total_estoque')) || 0);
            });
        }
    } catch (errEstoqueMap) {
        console.error("Erro ao buscar mapa de estoques:", errEstoqueMap);
    }

    // Fotos da página de uma vez: código da principal (menor sequência) e quantidade, sem ler as imagens
    // (o aplicativo baixa a miniatura por GET /produto/foto/:id?largura=200&sem_padrao=1)
    const fotosMap = new Map();
    if (prodCodigos.length) {
        try {
            const pub = require('../../utils/banco_empresa').banco('publico');
            const [linhas] = await dbPublico.query(`SELECT f.PRODUTO produto, f.CODIGO codigo, m.n qtd FROM ${pub}.fotos_prod f
                JOIN (SELECT PRODUTO, MIN(SEQ) s, COUNT(*) n FROM ${pub}.fotos_prod WHERE PRODUTO IN (:lista) GROUP BY PRODUTO) m
                  ON m.PRODUTO = f.PRODUTO AND m.s = f.SEQ`, { replacements: { lista: prodCodigos.map(Number) } });
            linhas.forEach((l) => fotosMap.set(Number(l.produto), { foto_id: Number(l.codigo), qtd_fotos: Number(l.qtd) }));
        } catch (errFotos) {
            console.error('Erro ao buscar as fotos dos produtos:', errFotos.message);
        }
    }

    // Unidades de todos os produtos da página de uma vez (antes: findOne por produto, sem ordem)
    let unidadesMap = new Map();
    try {
        unidadesMap = await unidadesEstoque.doProdutos(dbPublico, prodCodigos, { uso: 'entrada' });
    } catch (errUnid) {
        console.error("Erro ao buscar unidades dos produtos:", errUnid);
    }

    let lista_produtos = []
    for(let i = 0; i < produtos.length; i++){
        let produto = await AddTabela(produtos[i].dataValues, params)
        adicionarUnidades(produto, unidadesMap.get(Number(helper.verificarDecodificarPk(produto.codigo))) || [])
        
        const codNum = Number(helper.verificarDecodificarPk(produto.codigo));
        const estqCalculado = estoqueMap.get(codNum) ?? 0;
        produto.estoque = estqCalculado;

		if ((typeof setor !== 'undefined' && setor != '') &&
			(typeof empresa !== 'undefined' && empresa != '')) {
            try {
			    produto.estoque_real = await SetorService.getEstoqueReal(produto.codigo, setor, empresa);
            } catch (errEstoque) {
                console.error("Erro ao calcular estoque_real para produto " + produto.codigo + ":", errEstoque);
                produto.estoque_real = estqCalculado;
            }
		} else {
			produto.estoque_real = estqCalculado;
		}

        const fotoInfo = fotosMap.get(codNum);
        produto.tem_foto = !!fotoInfo;
        produto.foto_id = fotoInfo ? fotoInfo.foto_id : null;
        produto.qtd_fotos = fotoInfo ? fotoInfo.qtd_fotos : 0;

        const nomeMarca = marcaMap.get(produto.marca_id) || '-';
        produto.marca_nome = nomeMarca;
        produto.marca = { codigo: produto.marca_id, descricao: nomeMarca };
        
        lista_produtos.push(produto)
    }
    lista_produtos.total = await Produto.count({ where });
    
    return lista_produtos
}

/**
 * Unidades do produto na resposta: `unidades` (todas, padrão de entrada primeiro, com fator e fracionável),
 * `unidade_entrada` (a padrão de entrada, usada pela nota de entrada da web e do aplicativo), `unidade_saida` e
 * `unid_prod` (a unidade base, fator 1, como antes: vendas e lote de montagem leem a sigla e o fracionável dela).
 */
function adicionarUnidades(produto, lista) {
    const comCodigo = (u) => (u ? { ...u, codigo: u.id, produto: produto.codigo } : null);
    produto.unidades = lista.map(comCodigo);
    produto.unidade_entrada = comCodigo(lista.find((u) => u.padr_ent === 'S') || lista[0]);
    produto.unidade_saida = comCodigo(unidadesEstoque.ordenar(lista, 'saida')[0]);
    produto.unid_prod = comCodigo(unidadesEstoque.ordenar(lista, 'base')[0]);
    produto.unidade = produto.unid_prod ? produto.unid_prod.sigla : '';
}

module.exports.details = async function(params) {
	try{
		let produto = await Produto.findOne({ where: { codigo: params.codigo }});
		if (produto != null) {
			// Tabela de preços pedida (?tabela=); sem ela, a padrão
			produto = await AddTabela(produto.dataValues, params)
			produto.marca = await Marca.findOne({ where: {codigo: produto.marca_id}})
			produto.ult_fornecedor = await Fornecedor.findOne({ where: {codigo: produto.ult_fornecedor_id}})
			produto.grupo = await ProdutoGrupo.findOne({ where: {codigo: produto.grupo_id}})
			produto.subgrupo = await ProdutoSubgrupo.findOne({ where: {codigo: produto.subgrupo_id}})
			produto.categoria = await Categoria.findOne({ where: {codigo: produto.categoria_id}})

			produto.tabelas = await Tabelas(produto.codigo)
			produto.ult_compra = await UltimaCompra(produto.codigo)
			produto.estoque = await SetorEstoque(produto.codigo)
			adicionarUnidades(produto, (await unidadesEstoque.doProdutos(dbPublico, [helper.verificarDecodificarPk(produto.codigo)], { uso: 'entrada' })).get(Number(helper.verificarDecodificarPk(produto.codigo))) || [])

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

			if (typeof produto.estoque_real === 'undefined' || produto.estoque_real === "-") {
				if (Array.isArray(produto.estoque) && produto.estoque.length > 0) {
					let somaEstoque = 0;
					produto.estoque.forEach(s => {
						if (s.item && s.item.estoque !== undefined) {
							somaEstoque += parseFloat(s.item.estoque) || 0;
						}
					});
					produto.estoque_real = somaEstoque;
				} else {
					produto.estoque_real = 0;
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

		// Custo (custo médio, último custo, recálculo e bloqueio) só pelo serviço único de preços (services/precos)
		return await foundItem.update(require('../precos').custoMedio.semCamposDeCusto(produto))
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
		// Código de barras do produto (NUM_FABRICANTE) ou de qualquer unidade dele (unid_prod.CODIGO_BARRAS)
		const cod = String(params.codigo || '').trim();
		if (!cod) return null;
		let produto = await Produto.findOne({ where: { num_fabricante: cod } })
			|| await Produto.findOne({ where: porCodigoBarrasUnidade(cod) });
		if (produto != null) {
			produto = await AddTabela(produto.dataValues, params)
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