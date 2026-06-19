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
const ImportEstrutura = require('../../models/auxiliares/import_estrutura.js');
const PedidoItem = require('../../models/vendas/pedido_item.js');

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

module.exports.getImportacoes = async function(req, res) {
    try {
        const { pedido_id } = req.query;
        let where = {};
        if (pedido_id) {
            const dec_pedido_id = helper.verificarDecodificarPk(pedido_id);
            where.pedido_id = String(dec_pedido_id);
        }
        
        const importacoes = await ImportEstrutura.findAll({ where, raw: true });
        
        const importacoesCodificadas = importacoes.map(item => {
            // Converte os IDs armazenados como string para inteiros antes de codificar,
            // garantindo que a hash gerada pelo Hashids coincida com as chaves numéricas do frontend
            const numPedidoId = parseInt(item.pedido_id);
            const numProdutoId = parseInt(item.produto_id);
            
            return {
                ...item,
                codigo: helper.verificarCodificarPk(item.codigo),
                pedido_id: isNaN(numPedidoId) ? item.pedido_id : helper.verificarCodificarPk(numPedidoId),
                produto_id: isNaN(numProdutoId) ? item.produto_id : helper.verificarCodificarPk(numProdutoId)
            };
        });
        
        res.json({
            success: true,
            data: importacoesCodificadas
        });
    } catch (error) {
        console.error("Erro ao obter importações de estruturas:", error);
        res.status(500).json({
            success: false,
            message: "Erro interno no servidor ao obter importações de estruturas.",
            error: error.message
        });
    }
};

module.exports.getArvore = async function(req, res) {
    console.log(`[ARVORE API] Iniciando construção da árvore para o produto de entrada (ID codificado: ${req.params.id})`);
    try {
        const produtoId = helper.verificarDecodificarPk(req.params.id);
        console.log(`[ARVORE API] ID decodificado de entrada: ${produtoId}`);
        
        // Função recursiva interna para construir a árvore de engenharia com prevenção de loops
        async function construirArvore(prodId, parentQty = 1, visitados = new Set()) {
            console.log(`[ARVORE API] Processando ramificação do produto ID: ${prodId}. Visitados neste ramo:`, Array.from(visitados));
            
            if (visitados.has(prodId)) {
                console.warn(`[ARVORE API] Referência circular detectada para o produto ID: ${prodId}. Interrompendo a recursão neste ramo.`);
                return [];
            }
            
            const novosVisitados = new Set(visitados);
            novosVisitados.add(prodId);
            
            const componentes = await ProdEngenharia.findAll({
                where: { produto: prodId },
                raw: true
            });
            
            console.log(`[ARVORE API] Componentes encontrados para o produto ${prodId}:`, componentes.length);
            
            if (!componentes || componentes.length === 0) {
                return [];
            }
            
            const subprodutoIds = componentes.map(c => c.subproduto);
            const produtosInfo = await Produto.findAll({
                where: { codigo: { [Op.in]: subprodutoIds } },
                raw: true
            });
            
            const produtosMap = {};
            for (const prod of produtosInfo) {
                produtosMap[prod.codigo] = prod;
            }
            
            const unidadesInfo = await UnidProd.findAll({
                where: { produto: { [Op.in]: subprodutoIds }, padr_sai: 'S' },
                raw: true
            });
            
            const unidadesMap = {};
            for (const unid of unidadesInfo) {
                unidadesMap[unid.produto] = unid.sigla || 'UN';
            }
            
            const nos = [];
            for (const item of componentes) {
                const subId = item.subproduto;
                const subQty = parseFloat(item.quantidade || 0);
                const prodDetails = produtosMap[subId] || {};
                const siglaUnid = unidadesMap[subId] || 'UN';
                
                const node = {
                    prodId: helper.verificarCodificarPk(subId),
                    name: prodDetails.descricao || 'Componente sem descrição',
                    unit: siglaUnid,
                    qty: subQty * parentQty,
                    qty_unitaria: subQty,
                    codigo_sax: helper.verificarCodificarPk(subId),
                    expanded: true,
                    checked: true,
                    children: []
                };
                
                console.log(`[ARVORE API] Descendo recursivamente para o subproduto: ${subId} (${prodDetails.descricao || 's/d'})`);
                node.children = await construirArvore(subId, node.qty, novosVisitados);
                nos.push(node);
            }
            
            return nos;
        }
        
        const arvore = await construirArvore(produtoId, 1);
        console.log(`[ARVORE API] Árvore de engenharia construída com sucesso para o produto ${produtoId}`);
        res.json({ success: true, data: arvore });
        
    } catch (error) {
        console.error("[ARVORE API] Erro ao construir árvore de engenharia:", error);
        res.status(500).json({
            success: false,
            message: "Erro ao construir árvore de engenharia no servidor.",
            error: error.message
        });
    }
};

module.exports.importar = async function(req, res) {
    const { pedido_id, produto_pai_id, itens } = req.body;
    
    if (!pedido_id) {
        return res.json({ success: false, message: "Pedido não informado." });
    }
    
    if (!produto_pai_id) {
        return res.json({ success: false, message: "Produto pai (selecionado no pedido) não informado." });
    }
    
    if (!itens || !Array.isArray(itens) || itens.length === 0) {
        return res.json({ success: false, message: "Lista de itens da estrutura vazia ou inválida." });
    }
    
    const dec_pedido_id = helper.verificarDecodificarPk(pedido_id);
    const dec_produto_pai_id = helper.verificarDecodificarPk(produto_pai_id);

    if (!dec_pedido_id || dec_pedido_id === 'undefined') {
        return res.json({ success: false, message: "ID do pedido inválido ou não informado." });
    }

    if (!dec_produto_pai_id || dec_produto_pai_id === 'undefined') {
        return res.json({ success: false, message: "ID do produto inválido ou não informado." });
    }
    
    try {
        // Validação de duplicidade de importação de estrutura
        const itensPedido = await PedidoItem.findAll({ where: { orcamento: dec_pedido_id } });
        if (!itensPedido || itensPedido.length === 0) {
            return res.json({ success: false, message: "Este pedido não possui produtos cadastrados." });
        }
        
        const produtosNoPedido = [...new Set(itensPedido.map(item => item.produto))];
        
        const produtoTemEstrutura = await ProdEngenharia.findOne({ where: { produto: dec_produto_pai_id } });

        console.log("[IMPORTADOR API] Debug de Duplicidade:", {
            dec_pedido_id,
            dec_produto_pai_id,
            produtosNoPedidoLength: produtosNoPedido.length,
            produtosNoPedido,
            produtoTemEstrutura: produtoTemEstrutura ? true : false
        });

        if (produtosNoPedido.length === 1) {
            const importExistente = await ImportEstrutura.findOne({ where: { pedido_id: String(dec_pedido_id) } });
            console.log("[IMPORTADOR API] importExistente (pedido único):", importExistente ? importExistente.get({ plain: true }) : null);
            if (importExistente && produtoTemEstrutura) {
                return res.json({ success: false, message: "Este pedido possui apenas um produto e a estrutura dele já foi importada anteriormente." });
            }
        } else {
            const importExistente = await ImportEstrutura.findOne({
                where: {
                    pedido_id: String(dec_pedido_id),
                    produto_id: String(dec_produto_pai_id)
                }
            });
            console.log("[IMPORTADOR API] importExistente (múltiplos produtos):", importExistente ? importExistente.get({ plain: true }) : null);
            if (importExistente && produtoTemEstrutura) {
                return res.json({ success: false, message: "A estrutura deste produto para este pedido já foi importada anteriormente." });
            }
        }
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
            
            let codExtraido = null;
            let descFallback = '';
            
            // Extrai o código a partir da propriedade codigo_sax ou do material por regex
            if (item.codigo_sax && item.codigo_sax.trim() !== '') {
                codExtraido = item.codigo_sax.trim();
            }

            if (item.material && item.material.trim() !== '') {
                const matchMat = item.material.trim().match(/^([0-9a-zA-Z]+)\s*-\s*(.*)$/);
                if (matchMat) {
                    if (!codExtraido) {
                        codExtraido = matchMat[1].trim();
                    }
                    descFallback = matchMat[2].trim();
                } else {
                    descFallback = item.material.trim();
                }
            }

            // 1. Busca por código de registro original (num_original)
            const codOriginalBusca = item.codigo ? String(item.codigo).trim() : '';
            if (codOriginalBusca !== '') {
                const prodExistenteOrig = await Produto.findOne({ where: { num_original: codOriginalBusca } });
                if (prodExistenteOrig) {
                    produtoId = helper.verificarDecodificarPk(prodExistenteOrig.codigo);
                    console.log(`[IMPORTADOR API] Produto encontrado por num_original (${codOriginalBusca}). ID: ${produtoId}`);
                }
            }

            // 2. Se não encontrou, busca pelo código Sax (num_fabricante / PK)
            if (!produtoId && codExtraido) {
                let dec_codigo_sax = codExtraido;
                if (isNaN(dec_codigo_sax)) {
                    dec_codigo_sax = helper.verificarDecodificarPk(dec_codigo_sax);
                }
                const prodExistenteSax = await Produto.findOne({ where: { codigo: dec_codigo_sax } });
                if (prodExistenteSax) {
                    produtoId = helper.verificarDecodificarPk(prodExistenteSax.codigo);
                    console.log(`[IMPORTADOR API] Produto encontrado por codigo_sax (${codExtraido}). ID: ${produtoId}`);
                }
            }

            // 3. Se for a raiz (code === "1") e ainda não encontramos o produto na planilha
            if (!produtoId && item.code === "1") {
                // Verifica se o produto selecionado no pedido tem o mesmo código original ou se serve como fallback
                const prodPaiSelect = await Produto.findOne({ where: { codigo: dec_produto_pai_id } });
                if (prodPaiSelect && (prodPaiSelect.num_original === codOriginalBusca || codOriginalBusca === '')) {
                    produtoId = dec_produto_pai_id;
                    console.log(`[IMPORTADOR API] Produto raiz (code 1) associado ao produto do pedido. ID: ${produtoId}`);
                }
            }

            // 4. Cria um novo produto se ele não existir
            if (!produtoId) {
                // Se for a raiz "1" e não tiver descrição nem código para criar, usamos o fallback do pedido
                if (item.code === "1" && codOriginalBusca === '' && (item.name || '').trim() === '') {
                    produtoId = dec_produto_pai_id;
                    console.log(`[IMPORTADOR API] Fallback de segurança: usando produto do pedido para raiz sem dados. ID: ${produtoId}`);
                } else {
                    let descFinal = (item.name || '').trim();
                    if (descFinal === '') {
                        descFinal = descFallback;
                    }
                    if (descFinal === '') {
                        descFinal = 'PRODUTO SEM DESCRIÇÃO';
                    }

                    const numOriginal = item.codigo ? String(item.codigo).trim() : '';
                    const numFabricante = codExtraido ? String(codExtraido).trim() : '';
                    const pesoVal = isNaN(parseFloat(item.peso)) ? 0 : parseFloat(item.peso);

                    console.log(`[IMPORTADOR API] Criando novo produto. Código Original: ${numOriginal}, Descrição: ${descFinal}`);
                    const novoProduto = await Produto.create({
                        descricao: descFinal,
                        grade: 0,
                        grupo_id: defaultGrupo,
                        subgrupo_id: defaultSubgrupo,
                        num_fabricante: numFabricante,
                        num_original: numOriginal,
                        outro_cod: '',
                        ult_fornecedor_id: 0,
                        ult_custo: 0,
                        custo_medio: 0,
                        data_cadastro: dataAtual,
                        data_recad: dataAtual,
                        data_lancamento: dataAtual,
                        aplicacao: '',
                        peso: pesoVal,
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
                    
                    produtoId = helper.verificarDecodificarPk(novoProduto.codigo);
                    console.log(`[IMPORTADOR API] Novo produto criado com sucesso. ID interno: ${produtoId}`);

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
                }
            } else {
                console.log("[IMPORTADOR API] Produto já existente encontrado. ID:", produtoId);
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
        
        const linkExistente = await ImportEstrutura.findOne({
            where: {
                pedido_id: String(dec_pedido_id),
                produto_id: String(dec_produto_pai_id)
            }
        });
        if (!linkExistente) {
            await ImportEstrutura.create({
                pedido_id: String(dec_pedido_id),
                produto_id: String(dec_produto_pai_id)
            });
        }

        res.json({
            success: true,
            message: "Estrutura, componentes e roteiros cadastrados com sucesso.",
            mapaCodigos: mapaCodigos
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

module.exports.gerarOrdemProducao = async function(req, res) {
    const { pedidoId, produtos, usuarioId, filialId } = req.body;

    console.log("[IMPORTADOR API] Iniciando geração de ordens de produção. Payload recebido:", { pedidoId, produtos, usuarioId, filialId });

    if (!produtos || !Array.isArray(produtos) || produtos.length === 0) {
        console.log("[IMPORTADOR API] Erro: Lista de produtos para produção vazia.");
        return res.status(400).json({ success: false, message: "Lista de produtos para produção vazia." });
    }

    const dec_pedido_id = pedidoId ? helper.verificarDecodificarPk(pedidoId) : null;
    const finalUsuarioId = usuarioId ? helper.verificarDecodificarPk(usuarioId) : 1;
    const finalFilialId = filialId ? helper.verificarDecodificarPk(filialId) : 1;

    console.log("[IMPORTADOR API] IDs decodificados:", { dec_pedido_id, finalUsuarioId, finalFilialId });

    try {
        const dbProducao = require('../../databases/sq_producao');
        console.log("[IMPORTADOR API] Conexão com banco de dados de produção obtida com sucesso.");
        
        const opsGeradas = [];

        // Insere as OPs no banco de produção diretamente para os produtos selecionados
        for (const item of produtos) {
            const decProdId = helper.verificarDecodificarPk(item.produtoId);
            const qtd = parseFloat(item.quantidade) || 1;

            console.log(`[IMPORTADOR API] Buscando informações de cadastro para o produto ID: ${decProdId}`);
            const produtoInfo = await Produto.findOne({
                where: { codigo: decProdId },
                raw: true
            });

            if (!produtoInfo) {
                console.log(`[IMPORTADOR API] Produto ID ${decProdId} não encontrado no cadastro. Pulando.`);
                continue;
            }

            const descProd = produtoInfo.descricao;

            // Busca o roteiro na tabela operacoes antes de criar a OP para obter o operacaoId
            console.log(`[IMPORTADOR API] Buscando roteiro operacional na tabela operacoes para o produto ID: ${decProdId}`);
            const [operacoes] = await dbProducao.query(
                `SELECT CODIGO FROM operacoes WHERE cod_produto = ? AND roteiro = 1 AND setor = 1 LIMIT 1;`,
                { replacements: [decProdId] }
            );

            let operacaoId = null;
            if (operacoes && operacoes.length > 0) {
                operacaoId = operacoes[0].CODIGO;
                console.log(`[IMPORTADOR API] Roteiro operacional ativo encontrado. ID da operacao: ${operacaoId}`);
            } else {
                console.log(`[IMPORTADOR API] Nenhum roteiro cadastrado na tabela operacoes para o produto ID: ${decProdId}`);
            }

            console.log(`[IMPORTADOR API] Inserindo registro em producoes para o produto ID: ${decProdId} (${descProd}), Qtd: ${qtd}`);

            // Insere na tabela producoes
            const dataAtual = new Date();
            const dataFormatada = dataAtual.toISOString().slice(0, 19).replace('T', ' ');
            const previsaoPadrao = '1899-12-30 00:00:00';
            const terminoPadrao = '0000-00-00 00:00:00';

            const [resultInsert] = await dbProducao.query(
                `INSERT INTO producoes (PRODUTO, QUANTIDADE, LOTE, INICIO, PREVISAO, URGENTE, OBSERVACOES, SITUACAO, TERMINO, COD_PRODUCAO, FILIAL, SETOR_PRODUTO_ACABADO_ID, PRODUCAO_USUARIO_ID) 
                 VALUES (?, ?, '', ?, ?, 'N', '', 'A', ?, '', ?, 3, ?);`,
                {
                    replacements: [
                        decProdId,
                        qtd,
                        dataFormatada,
                        previsaoPadrao,
                        terminoPadrao,
                        finalFilialId,
                        finalUsuarioId
                    ]
                }
            );

            const producaoId = resultInsert;
            const codProducao = String(producaoId).padStart(7, '0');
            console.log(`[IMPORTADOR API] Registro em producoes inserido com sucesso. ID: ${producaoId}, COD_PRODUCAO formatado: ${codProducao}`);

            // Atualiza COD_PRODUCAO
            console.log(`[IMPORTADOR API] Atualizando COD_PRODUCAO para ${codProducao} no ID: ${producaoId}`);
            await dbProducao.query(
                `UPDATE producoes SET COD_PRODUCAO = ? WHERE CODIGO = ?;`,
                { replacements: [codProducao, producaoId] }
            );

            // Se houver pedido, insere na tabela ped_prod
            if (dec_pedido_id) {
                console.log(`[IMPORTADOR API] Vinculando OP ID ${producaoId} ao pedido ID ${dec_pedido_id} com quantidade ${qtd}`);
                await dbProducao.query(
                    `INSERT INTO ped_prod (PRODUCAO, PEDIDO, ITEM, QUANTIDADE) VALUES (?, ?, NULL, ?);`,
                    { replacements: [producaoId, dec_pedido_id, qtd] }
                );
            }

            // Se o roteiro operacional foi encontrado, insere as etapas correspondentes na tabela operacao_producao
            if (operacaoId) {
                // Busca as etapas na tabela itemoperacao
                console.log(`[IMPORTADOR API] Buscando etapas da operacao ID: ${operacaoId}`);
                const [itens] = await dbProducao.query(
                    `SELECT CODIGO, descricao, tempo_prev, cod_recurso, cod_celula_ter, FERRAMENTA FROM itemoperacao WHERE operacao = ?;`,
                    { replacements: [operacaoId] }
                );

                console.log(`[IMPORTADOR API] Encontradas ${itens ? itens.length : 0} etapas.`);

                if (itens && itens.length > 0) {
                    for (const item of itens) {
                        const codigoOp = item.CODIGO;
                        // Monta o código de barras padrão EAN-13
                        const codBarras = String(producaoId) + String(codigoOp).padStart(13 - String(producaoId).length, '0');
                        console.log(`[IMPORTADOR API] Inserindo etapa "${item.descricao}" para OP ID ${producaoId}. CodBarras: ${codBarras}, Operacao: ${operacaoId}`);

                        await dbProducao.query(
                            `INSERT INTO operacao_producao (PRODUCAO, COD_BARRAS, SEQUENCIA, CODIGO_OP, OPERACAO, TEMPO_PREV, COD_RECURSO, COD_CELULA_TER, SETUP, LOTE_PADRAO, FERRAMENTA, DESCRICAO, TIPO_LINHA, LINHA_PRODUCAO, TEMPO_PADRAO, SOBREPOSICAO, TEMPO_SOBRE, SITUACAO) 
                             VALUES (?, ?, 0, ?, ?, ?, ?, ?, '', 0.00000, ?, ?, '', '', '00:00:00', '', '', 'NÃO INICIADA');`,
                            {
                                replacements: [
                                    producaoId,
                                    codBarras,
                                    codigoOp,     // CODIGO_OP
                                    operacaoId,   // OPERACAO (ID do roteiro ao invés de 0 fixo)
                                    item.tempo_prev || '00:01:00',
                                    item.cod_recurso || 1,
                                    item.cod_celula_ter || 1,
                                    item.FERRAMENTA !== undefined && item.FERRAMENTA !== null ? item.FERRAMENTA : 0, // FERRAMENTA
                                    item.descricao || ''
                                ]
                            }
                        );
                    }
                }
            }

            opsGeradas.push({
                producaoId,
                codProducao,
                produtoId: helper.verificarCodificarPk(decProdId),
                descricao: descProd,
                quantidade: qtd
            });
        }

        console.log("[IMPORTADOR API] Fim do processamento de geração de OPs. Sucesso!");
        res.json({
            success: true,
            message: "Ordens de produção geradas com sucesso.",
            data: opsGeradas
        });
    } catch (error) {
        console.error("[IMPORTADOR API] Erro ao gerar ordens de produção:", error);
        res.status(500).json({
            success: false,
            message: "Erro interno ao gerar ordens de produção.",
            error: error.message
        });
    }
};