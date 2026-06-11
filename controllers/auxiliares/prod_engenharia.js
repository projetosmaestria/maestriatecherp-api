const Op = require('sequelize').Op;
const ProdEngenharia = require('../../models/auxiliares/prod_engenharia.js');
const Produto = require('../../models/compra/produto.js');
const helper = require('../../utils/helper.util');
const Grupo = require('../../models/geral/grupo');
const Subgrupo = require('../../models/geral/subgrupo');
const Marca = require('../../models/geral/marca');
const Categoria = require('../../models/geral/categoria');
const ClassFiscal = require('../../models/geral/class_fiscal');
const UnidProd = require('../../models/geral/unid_prod');
const UnidadeMedida = require('../../models/compra/unidade_medida');
const operacoesController = require('../ppcp/operacoes');

module.exports.index = async function(req, res) {
    if (typeof req.query.offset === 'undefined') {
        var offset = 0;
    } else {
        var offset = parseInt(req.query.offset);
    }
    if (typeof req.query.limit === 'undefined') {
        var limit = 100;
    } else {
        var limit = parseInt(req.query.limit);
    }

    var campo = "codigo";
    var ordem = "desc";
    if (typeof req.query.ordem !== 'undefined') {
        var req_ordem = JSON.parse(req.query.ordem);
        if (typeof req_ordem[0].campo !== 'undefined') {
            campo = req_ordem[0].campo;
        }
        if (typeof req_ordem[0].ordem !== 'undefined') {
            var ordem = req_ordem[0].ordem;
        }
    }

    var where = [];

    if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
        where.push({ 
            [Op.or]: { 
                codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, 
                nome: { [Op.like]: `%${req.query.texto}%` } 
            } 
        });
    }

    if (typeof req.query.produto !== 'undefined' && req.query.produto != '') {
        where.push({ produto: req.query.produto });
    }

    let prod_engenharia = null;
    let order_obj = [[campo, ordem]];

    if (limit == -1) {
        prod_engenharia = await ProdEngenharia.findAll({ 
            where: where, 
            order: order_obj,
            raw: true
        });
    } else {
        prod_engenharia = await ProdEngenharia.findAll({ 
            where: where, 
            offset: offset, 
            limit: limit, 
            order: order_obj,
            raw: true
        });
    }

    if (prod_engenharia.length > 0) {
        // Extrai todos os códigos de produtos distintos
        const produtosIds = [...new Set(prod_engenharia.map(item => item.subproduto))];
        
        // Busca todos os produtos de uma vez
        const produtos = await Produto.findAll({
            where: {
                codigo: { [Op.in]: produtosIds }
            },
            raw: true
        });

        const produtosMap = {};
        produtos.forEach(produto => {
            produtosMap[produto.codigo] = produto;
        });

        // Adiciona as informações do produto a cada item de prod_engenharia
        prod_engenharia = prod_engenharia.map(item => {
            return {
                ...item,
                produto_info: produtosMap[item.subproduto] || null
            };
        });
    }

    const prod_engenharia_count = await ProdEngenharia.count({ where });
    res.json({ "total": prod_engenharia_count, "data": prod_engenharia });
}

module.exports.read = async function(req, res) {
    const prod_engenharia = await ProdEngenharia.findOne({ 
        where: { 
            codigo: helper.verificarDecodificarPk(req.params.id) 
        },
        raw: true
    });

    if (!prod_engenharia) {
        return res.status(404).json({
            success: false,
            message: "Registro não encontrado"
        });
    }

    res.json({
        success: true,
        data: prod_engenharia
    });
}


module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const prod_engenharia = await ProdEngenharia.create(req.body);
	res.json(prod_engenharia);
}

module.exports.update = async function(req, res) {
  try {

    if (!Array.isArray(req.body)) {
      return res.status(400).json({
        success: false,
        message: "O corpo da requisição deve ser um array de produtos"
      });
    }

    const resultados = [];
    const dataAtual = new Date();

    for (const item of req.body) {
      try {
        if (!item.produto || !item.setor || item.estoque === undefined || !item.data_ultima_atualizacao) {
          resultados.push({
            produto: item.produto || 'não informado',
            success: false,
            message: "Dados incompletos para o produto"
          });
          continue;
        }

        // Busca o registro no banco de dados
        const registro = await ProdEngenharia.findOne({
          where: {
            produto: item.produto,
            setor: item.setor
          }
        });

        if (!registro) {
          resultados.push({
            produto: item.produto,
            success: false,
            message: "Produto não encontrado no setor especificado"
          });
          continue;
        }

        // Atualiza o estoque
        const estoqueAtual = parseFloat(registro.estoque);
        const quantidade = parseFloat(item.estoque);

        if (isNaN(estoqueAtual) || isNaN(quantidade)) {
          resultados.push({
            produto: item.produto,
            success: false,
            message: "Valores de estoque inválidos"
          });
          continue;
        }

        const novoEstoque = quantidade;
        await registro.update({
          estoque: novoEstoque.toFixed(7),
          data_ultima_atualizacao: item.data_ultima_atualizacao || dataAtual
        });

        resultados.push({
          produto: item.produto,
          success: true,
          message: "Estoque atualizado com sucesso",
          estoque_anterior: estoqueAtual,
          estoque_novo: novoEstoque,
          data_atualizacao: item.data_ultima_atualizacao || dataAtual
        });

      } catch (error) {
        resultados.push({
          produto: item.produto || 'não informado',
          success: false,
          message: error.message
        });
      }
    }

    // Verifica se todos os resultados foram bem-sucedidos
    const todosSucesso = resultados.every(r => r.success);

    // Retorna a resposta apropriada
    res.status(todosSucesso ? 200 : 207).json({
      success: todosSucesso,
      message: todosSucesso ?
        "Todos os produtos foram atualizados" :
        "Alguns produtos não foram atualizados",
      results: resultados
    });

  } catch (error) {
    console.error("Erro na atualização de estoque:", error);
    res.status(500).json({
      success: false,
      message: "Erro interno no servidor",
      error: error.message
    });
  }
};

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await ProdEngenharia.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Engenharia do Produto ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Engenharia do Produto ${id} nãoo encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) Engenharia do Produto " + id
		});
	});
}

module.exports.importar = async function(req, res) {
    const { produto_pai_id, itens } = req.body;
    
    if (!produto_pai_id) {
        return res.status(400).json({ success: false, message: "Produto pai (selecionado no pedido) não informado." });
    }
    
    if (!itens || !Array.isArray(itens) || itens.length === 0) {
        return res.status(400).json({ success: false, message: "Lista de itens da estrutura vazia ou inválida." });
    }
    
    // Decodifica o produto_pai_id se estiver codificado
    const dec_produto_pai_id = helper.verificarDecodificarPk(produto_pai_id);
    
    try {
        // Obter os IDs de chaves estrangeiras padrão do banco de dados para evitar violações de FK
        const grupoPadrao = await Grupo.findOne({ where: { ativo: 'S' } });
        const subgrupoPadrao = await Subgrupo.findOne({ where: { ativo: 'S' } });
        const marcaPadrao = await Marca.findOne({ where: { ativo: 'S' } });
        const categoriaPadrao = await Categoria.findOne({ where: { ativo: 'S' } });
        const classFiscalPadrao = await ClassFiscal.findOne();

        const defaultGrupo = grupoPadrao ? helper.verificarDecodificarPk(grupoPadrao.codigo) : 1;
        const defaultSubgrupo = subgrupoPadrao ? subgrupoPadrao.codigo : 1;
        const defaultMarca = marcaPadrao ? helper.verificarDecodificarPk(marcaPadrao.codigo) : 1;
        const defaultCategoria = categoriaPadrao ? helper.verificarDecodificarPk(categoriaPadrao.codigo) : 1;
        const defaultClassFiscal = classFiscalPadrao ? helper.verificarDecodificarPk(classFiscalPadrao.codigo) : 1;

        // 1. Mapeamento de códigos hierárquicos para o ID do produto cadastrado/encontrado
        const mapaCodigos = {};
        // O "1" é a raiz, que é o produto pai selecionado
        mapaCodigos["1"] = dec_produto_pai_id;
        
        // 2. Ordenar os itens "de trás para frente"
        // Queremos que nós folha (códigos mais profundos) sejam cadastrados primeiro.
        const itensOrdenados = [...itens].sort((a, b) => {
            const pontosA = a.code.split('.').length;
            const pontosB = b.code.split('.').length;
            if (pontosA !== pontosB) {
                return pontosB - pontosA; // Mais profundo primeiro
            }
            return b.code.localeCompare(a.code); // Ordem alfabética reversa para o mesmo nível
        });
        
        const dataAtual = new Date().toISOString().split('T')[0];
        
        // 3. Cadastrar os produtos de trás para frente no cadastro de produtos
        for (const item of itensOrdenados) {
            let produtoId = null;
            
            if (item.code === "1") {
                // O código 1 representa o próprio produto selecionado no pedido (já existente)
                produtoId = dec_produto_pai_id;
            } else {
                // Verifica se o Código do Sax foi informado
                if (item.codigo_sax && item.codigo_sax.trim() !== '') {
                    let dec_codigo_sax = item.codigo_sax.trim();
                    // Se não for puramente numérico, decodifica como hash
                    if (isNaN(dec_codigo_sax)) {
                        dec_codigo_sax = helper.verificarDecodificarPk(dec_codigo_sax);
                    }
                    // Consulta no cadastro de produtos se existe
                    const prodExistente = await Produto.findOne({ where: { codigo: dec_codigo_sax } });
                    if (prodExistente) {
                        produtoId = dec_codigo_sax;
                    }
                }
                
                // Se não encontrou ou não foi informado o código do Sax, cadastra um novo
                if (!produtoId) {
                    const novoProduto = await Produto.create({
                        descricao: item.name,
                        grade: 0,
                        grupo_id: defaultGrupo,
                        subgrupo_id: defaultSubgrupo,
                        num_fabricante: '',
                        num_original: '',
                        outro_cod: '',
                        ult_fornecedor_id: 0,
                        ult_custo: 0,
                        custo_medio: 0,
                        data_cadastro: dataAtual,
                        data_recad: dataAtual,
                        data_lancamento: dataAtual,
                        aplicacao: '',
                        peso: isNaN(parseFloat(item.peso)) ? 0 : parseFloat(item.peso),
                        destacar: 'N',
                        categoria_id: defaultCategoria,
                        estoque_min: 0,
                        garantia: 0,
                        volumes: 0,
                        tipo: 0,
                        lote_economico: 0,
                        descricao_ecommerce: '',
                        informacao_html: '',
                        observacoes1: '',
                        observacoes2: '',
                        observacoes3: '',
                        origem: '0',
                        produto_sem_gtin: 'S',
                        contr_lote_serie: 'N',
                        ativar_recursos_wms: 'N',
                        class_fiscal: defaultClassFiscal,
                        marca_id: defaultMarca,
                        url_video: '',
                        ativar_dropship: 'N',
                        cest: '0',
                        ativo: 'S',
                        integrar_wapstore: 'N',
                        mov_saldo: 'N'
                    });
                    
                    // O código gerado
                    produtoId = helper.verificarDecodificarPk(novoProduto.codigo);

                    // --- VINCULO DE UNIDADE E PRODUTO (unid_prod) ---
                    let unidSigla = (item.unit || 'un').trim();
                    const unidMedida = await UnidadeMedida.findOne({ where: { sigla: unidSigla } });
                    let codUnid = 1;
                    if (unidMedida) {
                        codUnid = helper.verificarDecodificarPk(unidMedida.codigo);
                        unidSigla = unidMedida.sigla;
                    }
                    
                    await UnidProd.create({
                        codunid: codUnid,
                        produto: produtoId,
                        item: 1,
                        descricao: unidSigla,
                        sigla: unidSigla,
                        fracionavel: 'S',
                        fator_val: 1,
                        fator_qtde: 1,
                        padr_ent: 'S',
                        padr_sai: 'S',
                        codigo_barras: ''
                    });
                } else {
                    console.log("[IMPORTADOR API] Produto já existente encontrado. ID:", produtoId);
                }
            }
            
            // Salva o ID do produto para este código hierárquico
            mapaCodigos[item.code] = produtoId;

            // --- DELEGANDO CADASTRO DE ROTEIRO E ETAPAS ---
            // Só cria o roteiro se possuir etapas preenchidas na planilha
            if (item.etapas_adicionais && Array.isArray(item.etapas_adicionais) && item.etapas_adicionais.length > 0) {
                await operacoesController.salvarRoteiroEItens(produtoId, item.etapas_adicionais);
            }
        }
        
        // 4. Cadastrar as relações de Engenharia na tabela `com_prod` (ProdEngenharia)
        const relacoesEngenharia = {};
        
        for (const item of itens) {
            const parts = item.code.split('.');
            if (parts.length > 1) {
                const paiCode = parts.slice(0, -1).join('.');
                if (!relacoesEngenharia[paiCode]) {
                    relacoesEngenharia[paiCode] = [];
                }
                relacoesEngenharia[paiCode].push(item);
            }
        }
        
        // Limpar engenharia existente para os pais envolvidos para evitar duplicidade
        const paisParaLimpar = Object.keys(relacoesEngenharia).map(paiCode => mapaCodigos[paiCode]).filter(id => id !== null && id !== undefined);
        if (paisParaLimpar.length > 0) {
            await ProdEngenharia.destroy({
                where: {
                    produto: { [Op.in]: paisParaLimpar },
                    origem: 'ESTRUTURA'
                }
            });
        }
        
        for (const [paiCode, filhos] of Object.entries(relacoesEngenharia)) {
            const paiProdutoId = mapaCodigos[paiCode];
            if (!paiProdutoId) continue;
            
            let seq = 10;
            for (const child of filhos) {
                const filhoProdutoId = mapaCodigos[child.code];
                if (!filhoProdutoId) continue;
                
                await ProdEngenharia.create({
                    produto: paiProdutoId,
                    seq: seq,
                    subproduto: filhoProdutoId,
                    quantidade: isNaN(parseFloat(child.qty)) ? 1 : parseFloat(child.qty),
                    sincronizado: 0,
                    perda: 0,
                    origem: 'ESTRUTURA'
                });
                
                seq += 10;
            }
        }
        
        res.json({
            success: true,
            message: "Estrutura, componentes e roteiros cadastrados com sucesso."
        });
        
    } catch (error) {
        console.error("[IMPORTADOR API] Erro ao importar engenharia e roteiro:", error);
        res.status(500).json({
            success: false,
            message: "Erro interno ao processar importação.",
            error: error.message
        });
    }
};