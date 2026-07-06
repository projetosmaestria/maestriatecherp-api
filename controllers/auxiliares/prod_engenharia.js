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
        // Retorna array vazio pois a tabela import_estrutura foi descontinuada
        res.json({
            success: true,
            data: []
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

// Obtém as operações (roteiro de produção) de um produto a partir do banco de dados
async function obterOperacoesProduto(prodId) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        
        // Busca se existe um roteiro para o produto
        const [operacoes] = await dbProducao.query(
            `SELECT CODIGO FROM operacoes WHERE cod_produto = ? AND roteiro = 1 AND setor = 1 LIMIT 1;`,
            { replacements: [prodId] }
        );
        
        if (operacoes && operacoes.length > 0) {
            const operacaoId = operacoes[0].CODIGO;
            
            // Busca as etapas detalhadas do roteiro com a máquina associada ao recurso
            const [itens] = await dbProducao.query(
                `SELECT i.CODIGO, i.descricao, i.tempo_prev, i.cod_recurso, i.cod_celula_ter, i.FERRAMENTA, r.COD_TIPO AS cod_maquina 
                 FROM itemoperacao i 
                 LEFT JOIN recursos r ON r.CODIGO = i.cod_recurso 
                 WHERE i.operacao = ? ORDER BY i.CODIGO ASC;`,
                { replacements: [operacaoId] }
            );
            
            if (itens && itens.length > 0) {
                return itens.map((it, idx) => ({
                    itemoperacaoId: it.CODIGO,
                    seq: String((idx + 1) * 10),
                    name: it.descricao || '',
                    time: it.tempo_prev || '',
                    resource: it.cod_recurso ? String(it.cod_recurso) : '',
                    cod_celula_ter: it.cod_celula_ter || null,
                    cod_maquina: it.cod_maquina || null
                }));
            }
        }
    } catch (err) {
        console.error(`[ARVORE API] Erro ao obter operacoes para o produto ID ${prodId}:`, err);
    }
    return [];
}

// Lista todas as células de trabalho disponíveis na tabela celulas_trab
module.exports.listarCelulas = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const [celulas] = await dbProducao.query(
            `SELECT CODIGO, NOME FROM celulas_trab ORDER BY NOME ASC;`
        );
        res.json({ success: true, data: celulas || [] });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Erro ao listar células de trabalho.', error: err.message });
    }
};

// Lista todas as maquinas disponíveis
module.exports.listarMaquinas = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const [maquinas] = await dbProducao.query(
            `SELECT CODIGO, DESCRICAO, CELULA_TRAB FROM maquinas ORDER BY DESCRICAO ASC;`
        );
        res.json({ success: true, data: maquinas || [] });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Erro ao listar maquinas.', error: err.message });
    }
};

// Lista todos os recursos disponíveis
module.exports.listarRecursos = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const [recursos] = await dbProducao.query(
            `SELECT CODIGO, NOME, COD_TIPO FROM recursos ORDER BY NOME ASC;`
        );
        res.json({ success: true, data: recursos || [] });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Erro ao listar recursos.', error: err.message });
    }
};

// Atualiza o cod_celula_ter de um itemoperacao específico
module.exports.atualizarCelulaItemOperacao = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const { itemoperacaoId, cod_celula_ter } = req.body;

        if (!itemoperacaoId) {
            return res.status(400).json({ success: false, message: 'itemoperacaoId não informado.' });
        }

        await dbProducao.query(
            `UPDATE itemoperacao SET COD_CELULA_TER = ? WHERE CODIGO = ?;`,
            { replacements: [cod_celula_ter, itemoperacaoId] }
        );

        res.json({ success: true, message: 'Célula de trabalho atualizada com sucesso.' });
    } catch (err) {
        console.error('[CELULAS API] Erro ao atualizar célula do itemoperacao:', err);
        res.status(500).json({ success: false, message: 'Erro ao atualizar célula de trabalho.', error: err.message });
    }
};

module.exports.getArvore = async function(req, res) {
    try {
        const produtoId = helper.verificarDecodificarPk(req.params.id);
        
        // Função recursiva interna para construir a árvore de engenharia com prevenção de loops
        async function construirArvore(prodId, parentQty = 1, visitados = new Set()) {
            
            if (visitados.has(prodId)) {
                return [];
            }
            
            const novosVisitados = new Set(visitados);
            novosVisitados.add(prodId);
            
            const componentes = await ProdEngenharia.findAll({
                where: { produto: prodId },
                raw: true
            });
            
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
                    operations: await obterOperacoesProduto(subId),
                    children: []
                };
                
                node.children = await construirArvore(subId, node.qty, novosVisitados);
                nos.push(node);
            }
            
            return nos;
        }
        
        const arvore = await construirArvore(produtoId, 1);
        const rootOps = await obterOperacoesProduto(produtoId);
        
        res.json({ success: true, data: arvore, operations: rootOps });
        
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
                    if (!codExtraido) codExtraido = matchMat[1].trim();
                    descFallback = matchMat[2].trim();
                } else {
                    descFallback = item.material.trim();
                }
            }

            // Também tenta extrair do NOME/DESCRIÇÃO se estiver no formato "código - descrição"
            if (item.name && item.name.trim() !== '') {
                const matchName = item.name.trim().match(/^([0-9a-zA-Z]+)\s*-\s*(.*)$/);
                if (matchName) {
                    if (!codExtraido) codExtraido = matchName[1].trim();
                    item.name = matchName[2].trim(); // Limpa o nome para não ficar com o código na frente
                }
            }

            // E tenta extrair da própria coluna CÓDIGO caso o usuário tenha colado tudo lá
            let codOriginalBusca = item.codigo ? String(item.codigo).trim() : '';
            if (codOriginalBusca !== '') {
                const matchCod = codOriginalBusca.match(/^([0-9a-zA-Z]+)\s*-\s*(.*)$/);
                if (matchCod) {
                    codOriginalBusca = matchCod[1].trim(); // Fica só o código para o Passo 1
                    if (!codExtraido) codExtraido = codOriginalBusca; // Joga pro Passo 2 também
                    if (!item.name || item.name.trim() === '') item.name = matchCod[2].trim();
                }
            }

            // 0. Se for um item de cor, faz busca especial baseada no código de cor original
            if (item.is_cor && item.codigo_cor_original) {
                // Tenta buscar primeiro pelo código alfanumérico (num_original)
                const prodCorOrig = await Produto.findOne({
                    where: { num_original: item.codigo_cor_original.trim() }
                });
                
                if (prodCorOrig) {
                    produtoId = helper.verificarDecodificarPk(prodCorOrig.codigo);
                } else {
                    // Se não encontrou, tenta buscar pela chave primária
                    const codCorNum = parseInt(item.codigo_cor_original, 10);
                    if (!isNaN(codCorNum)) {
                        const prodCorExistente = await Produto.findOne({
                            where: { codigo: codCorNum }
                        });
                        if (prodCorExistente) {
                            produtoId = helper.verificarDecodificarPk(prodCorExistente.codigo);
                        }
                    }
                }
            }

            // 1. Busca por código de registro original (num_original)
            if (!produtoId) {
                const buscaOriginalFinal = codExtraido ? String(codExtraido).trim() : (codOriginalBusca !== '' ? codOriginalBusca : '');
                


                if (buscaOriginalFinal !== '') {
                    const prodExistenteOrig = await Produto.findOne({ where: { num_original: buscaOriginalFinal } });
                    if (prodExistenteOrig) {
                        produtoId = helper.verificarDecodificarPk(prodExistenteOrig.codigo);
                    }
                }
            }

            // 2. Se não encontrou, busca pelo código Sax (num_fabricante / PK)
            if (!produtoId && codExtraido) {
                const prodExistenteFab = await Produto.findOne({ where: { num_fabricante: String(codExtraido).trim() } });
                
                if (prodExistenteFab) {
                    produtoId = helper.verificarDecodificarPk(prodExistenteFab.codigo);
                } else {
                    // Se não encontrou, tenta buscar pela chave primária (codigo)
                    let dec_codigo_sax = codExtraido;
                    if (isNaN(dec_codigo_sax)) {
                        dec_codigo_sax = helper.verificarDecodificarPk(dec_codigo_sax);
                    } else {
                        // Converte para número para buscar o ID correto (ex: "000672" -> 672)
                        dec_codigo_sax = parseInt(dec_codigo_sax, 10);
                    }
                    
                    if (dec_codigo_sax) {
                        const prodExistenteSax = await Produto.findOne({ where: { codigo: dec_codigo_sax } });
                        if (prodExistenteSax) {
                            produtoId = helper.verificarDecodificarPk(prodExistenteSax.codigo);
                        }
                    }
                }
            }

            // 3. Se for a raiz (code === "1") e ainda não encontramos o produto na planilha
            if (!produtoId && item.code === "1") {
                // Verifica se o produto selecionado no pedido tem o mesmo código original ou se serve como fallback
                const prodPaiSelect = await Produto.findOne({ where: { codigo: dec_produto_pai_id } });
                const buscaOriginalFinal = codExtraido ? String(codExtraido).trim() : (codOriginalBusca !== '' ? codOriginalBusca : '');
                
                if (prodPaiSelect && (prodPaiSelect.num_original === buscaOriginalFinal || buscaOriginalFinal === '')) {
                    produtoId = dec_produto_pai_id;
                }
            }

            // 4. Cria um novo produto se ele não existir
            if (!produtoId) {
                // Se for a raiz "1" e não tiver descrição nem código para criar, usamos o fallback do pedido
                if (item.code === "1" && codOriginalBusca === '' && (item.name || '').trim() === '') {
                    produtoId = dec_produto_pai_id;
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
                    const tipoProd = item.is_cor ? 1 : 0;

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
                        tipo: tipoProd,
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

                    // --- VINCULO DE UNIDADE E PRODUTO (unid_prod) ---
                    let unidSigla = (item.unit || 'un').trim();
                    let unidMedida = await UnidadeMedida.findOne({ where: { sigla: unidSigla } });
                    
                    // Valida variações comuns da sigla de metro quadrado (M2 e M²) no banco de dados
                    if (!unidMedida) {
                        let fallbackSigla = null;
                        if (unidSigla.toUpperCase() === 'M2') {
                            fallbackSigla = 'M²';
                        } else if (unidSigla.toUpperCase() === 'M²') {
                            fallbackSigla = 'M2';
                        }
                        if (fallbackSigla) {
                            unidMedida = await UnidadeMedida.findOne({ where: { sigla: fallbackSigla } });
                        }
                    }

                    let codUnid = 1;
                    if (unidMedida) {
                        codUnid = helper.verificarDecodificarPk(unidMedida.codigo);
                        unidSigla = unidMedida.sigla;
                    }

                    // Garante a gravação padronizada como 'M2' para metro quadrado no banco
                    if (unidSigla.toUpperCase() === 'M²' || unidSigla.toUpperCase() === 'M2') {
                        unidSigla = 'M2';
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
                
            }
            
            // Salva o ID do produto para este código hierárquico
            mapaCodigos[item.code] = produtoId;

            // --- DELEGANDO CADASTRO DE ROTEIRO E ETAPAS ---
            // Só cria o roteiro se possuir etapas preenchidas na planilha
            if (item.etapas_adicionais && Array.isArray(item.etapas_adicionais) && item.etapas_adicionais.length > 0) {
                await operacoesController.salvarRoteiroEItens(produtoId, item.etapas_adicionais);
            }
        }

        // Garante que o item raiz "1" sempre aponte para o produto do pedido selecionado,
        mapaCodigos["1"] = dec_produto_pai_id;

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
        
        // Ordenar os pais pela profundidade da árvore (maior número de pontos primeiro) para vincular de trás pra frente
        const niveisOrdenados = Object.keys(relacoesEngenharia).sort((a, b) => {
            const profA = a.split('.').length;
            const profB = b.split('.').length;
            return profB - profA; // Decrescente
        });

        for (const paiCode of niveisOrdenados) {
            const filhos = relacoesEngenharia[paiCode];
            const paiProdutoId = mapaCodigos[paiCode];
            
            if (!paiProdutoId) {
                continue;
            }
            
            let seq = 10;
            for (const child of filhos) {
                const filhoProdutoId = mapaCodigos[child.code];
                
                if (!filhoProdutoId) {
                    continue;
                }
                
                try {
                    await ProdEngenharia.create({
                        produto: paiProdutoId,
                        seq: seq,
                        subproduto: filhoProdutoId,
                        quantidade: isNaN(parseFloat(child.qty)) ? 1 : parseFloat(child.qty),
                        sincronizado: 0,
                        perda: 0,
                        origem: 'ESTRUTURA'
                    });
                } catch (e) {
                    console.error(`[DEBUG] Erro ao criar engenharia PAI (${paiProdutoId}) -> FILHO (${filhoProdutoId}):`, e);
                }
                
                seq += 10;
            }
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

function parseTimeToMinutes(timeStr) {
    if (!timeStr) return 0;
    const parts = String(timeStr).split(':');
    if (parts.length === 3) {
        return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10) + parseInt(parts[2], 10) / 60;
    } else if (parts.length === 2) {
        return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
    }
    return parseFloat(timeStr) || 0;
}

function formatMySqlDate(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

module.exports.gerarOrdemProducao = async function(req, res) {
    const { pedidoId, produtos, usuarioId, filialId } = req.body;

    if (!produtos || !Array.isArray(produtos) || produtos.length === 0) {
        console.error("[IMPORTADOR API] Erro: Lista de produtos para produção vazia.");
        return res.status(400).json({ success: false, message: "Lista de produtos para produção vazia." });
    }

    const dec_pedido_id = pedidoId ? helper.verificarDecodificarPk(pedidoId) : null;
    const finalUsuarioId = usuarioId ? helper.verificarDecodificarPk(usuarioId) : 1;
    const finalFilialId = filialId ? helper.verificarDecodificarPk(filialId) : 1;

    try {
        const dbProducao = require('../../databases/sq_producao');
        
        const opsGeradas = [];

        // Insere as OPs no banco de produção diretamente para os produtos selecionados
        for (const item of produtos) {
            const decProdId = helper.verificarDecodificarPk(item.produtoId);
            const qtd = parseFloat(item.quantidade) || 1;

            const produtoInfo = await Produto.findOne({
                where: { codigo: decProdId },
                raw: true
            });

            if (!produtoInfo) {
                continue;
            }

            const descProd = produtoInfo.descricao;

            // Busca o roteiro na tabela operacoes antes de criar a OP para obter o operacaoId
            const [operacoes] = await dbProducao.query(
                `SELECT CODIGO FROM operacoes WHERE cod_produto = ? AND roteiro = 1 AND setor = 1 LIMIT 1;`,
                { replacements: [decProdId] }
            );

            let operacaoId = null;
            if (operacoes && operacoes.length > 0) {
                operacaoId = operacoes[0].CODIGO;
            }

            // Insere na tabela producoes
            const dataAtual = new Date();
            const dataFormatada = dataAtual.toISOString().slice(0, 19).replace('T', ' ');
            const previsaoPadrao = '1899-12-30 00:00:00';
            const terminoPadrao = '0000-00-00 00:00:00';

            // Converte datetime-local ("YYYY-MM-DDTHH:MM" ou "YYYY-MM-DD HH:MM") para formato MySQL
            function parseDateTimeToMySQL(raw) {
                if (!raw) return null;
                const normalized = raw.replace('T', ' ');
                // Garante que o valor tenha segundos
                return normalized.length === 16 ? normalized + ':00' : normalized.slice(0, 19);
            }

            let dataInicio = parseDateTimeToMySQL(item.data_inicio) || dataFormatada;
            let dataFim    = parseDateTimeToMySQL(item.data_fim)    || previsaoPadrao;

            if (Array.isArray(item.operacoes) && item.operacoes.length > 0) {
                const opsFrontOrdenadas = [...item.operacoes].sort((a, b) => parseInt(a.seq) - parseInt(b.seq));
                if (opsFrontOrdenadas[0] && opsFrontOrdenadas[0].data_inicio) {
                    dataInicio = parseDateTimeToMySQL(opsFrontOrdenadas[0].data_inicio);
                }
                if (opsFrontOrdenadas[opsFrontOrdenadas.length - 1] && opsFrontOrdenadas[opsFrontOrdenadas.length - 1].data_fim) {
                    dataFim = parseDateTimeToMySQL(opsFrontOrdenadas[opsFrontOrdenadas.length - 1].data_fim);
                }
            }

            const [resultInsert] = await dbProducao.query(
                `INSERT INTO producoes (PRODUTO, QUANTIDADE, LOTE, INICIO, PREVISAO, URGENTE, OBSERVACOES, SITUACAO, TERMINO, COD_PRODUCAO, FILIAL, SETOR_PRODUTO_ACABADO_ID, PRODUCAO_USUARIO_ID) 
                 VALUES (?, ?, '', ?, ?, 'N', '', 'A', ?, '', ?, 3, ?);`,
                {
                    replacements: [
                        decProdId,
                        qtd,
                        dataInicio,
                        dataFim,
                        terminoPadrao,
                        finalFilialId,
                        finalUsuarioId
                    ]
                }
            );

            const producaoId = resultInsert;
            const codProducao = String(producaoId).padStart(7, '0');

            // Atualiza COD_PRODUCAO
            await dbProducao.query(
                `UPDATE producoes SET COD_PRODUCAO = ? WHERE CODIGO = ?;`,
                { replacements: [codProducao, producaoId] }
            );

            // Se houver pedido, insere na tabela ped_prod
            if (dec_pedido_id) {
                await dbProducao.query(
                    `INSERT INTO ped_prod (PRODUCAO, PEDIDO, ITEM, QUANTIDADE) VALUES (?, ?, NULL, ?);`,
                    { replacements: [producaoId, dec_pedido_id, qtd] }
                );
            }

            // Se o roteiro operacional foi encontrado, insere as etapas correspondentes na tabela operacao_producao
            if (operacaoId) {
                // Busca as etapas na tabela itemoperacao
                const [itens] = await dbProducao.query(
                    `SELECT CODIGO, descricao, tempo_prev, cod_recurso, cod_celula_ter, FERRAMENTA FROM itemoperacao WHERE operacao = ?;`,
                    { replacements: [operacaoId] }
                );

                if (itens && itens.length > 0) {
                    // Monta mapa de configurações editadas pelo usuário (tempos e vínculos)
                    const configsEditadas = {};
                    if (Array.isArray(item.operacoes) && item.operacoes.length > 0) {
                        item.operacoes.forEach((opFront, idx) => {
                            if (itens[idx]) {
                                configsEditadas[itens[idx].CODIGO] = {
                                    time: opFront.time,
                                    celula: opFront.celula,
                                    maquina: opFront.maquina,
                                    recurso: opFront.recurso,
                                    data_inicio: opFront.data_inicio,
                                    data_fim: opFront.data_fim
                                };
                            }
                        });
                    }

                    let correnteInicio = new Date(dataInicio.replace(' ', 'T'));
                    if (isNaN(correnteInicio.getTime())) {
                        correnteInicio = new Date();
                    }
                    let itemSequencial = 1;

                    for (const operacaoItem of itens) {
                        const codigoOp = operacaoItem.CODIGO;
                        // Monta o código de barras padrão EAN-13
                        const codBarras = String(producaoId) + String(codigoOp).padStart(13 - String(producaoId).length, '0');

                        const config = configsEditadas[codigoOp] || {};
                        const tempoPrev = config.time || operacaoItem.tempo_prev;
                        const codRecurso = config.recurso || operacaoItem.cod_recurso || 1;
                        const codCelula = config.celula || operacaoItem.cod_celula_ter || 1;
                        const codMaquina = config.maquina || null;

                        // Atualiza os vínculos globais se foram enviados
                        if (codMaquina && codCelula) {
                            await dbProducao.query(`UPDATE maquinas SET CELULA_TRAB = ? WHERE CODIGO = ?;`, { replacements: [codCelula, codMaquina] });
                        }
                        if (codRecurso && codMaquina) {
                            await dbProducao.query(`UPDATE recursos SET COD_TIPO = ? WHERE CODIGO = ?;`, { replacements: [codMaquina, codRecurso] });
                        }

                        let dataInicioOp;
                        let dataPrevisaoOp;

                        if (config.data_inicio && config.data_fim) {
                            dataInicioOp = new Date(config.data_inicio.replace('T', ' '));
                            dataPrevisaoOp = new Date(config.data_fim.replace('T', ' '));
                            if (!isNaN(dataPrevisaoOp.getTime())) {
                                correnteInicio = new Date(dataPrevisaoOp);
                            }
                        } else {
                            const duracaoLoteMinutos = parseTimeToMinutes(tempoPrev) * qtd;
                            dataInicioOp = new Date(correnteInicio);
                            correnteInicio.setMinutes(correnteInicio.getMinutes() + duracaoLoteMinutos);
                            dataPrevisaoOp = new Date(correnteInicio);
                        }

                        const [resultInsertOp] = await dbProducao.query(
                            `INSERT INTO operacao_producao (PRODUCAO, COD_BARRAS, SEQUENCIA, CODIGO_OP, OPERACAO, TEMPO_PREV, COD_RECURSO, COD_CELULA_TER, SETUP, LOTE_PADRAO, FERRAMENTA, DESCRICAO, TIPO_LINHA, LINHA_PRODUCAO, TEMPO_PADRAO, SOBREPOSICAO, TEMPO_SOBRE, SITUACAO, DATA_INICIO, DATA_FIM) 
                             VALUES (?, ?, 0, ?, ?, ?, ?, ?, '', 0.00000, ?, ?, '', '', '00:00:00', '', '', 'NÃO INICIADA', ?, ?);`,
                            {
                                replacements: [
                                    producaoId,
                                    codBarras,
                                    codigoOp,
                                    operacaoId,
                                    tempoPrev || '00:01:00',
                                    codRecurso,
                                    codCelula,
                                    operacaoItem.FERRAMENTA !== undefined && operacaoItem.FERRAMENTA !== null ? operacaoItem.FERRAMENTA : 0,
                                    operacaoItem.descricao || '',
                                    formatMySqlDate(dataInicioOp),
                                    formatMySqlDate(dataPrevisaoOp)
                                ]
                            }
                        );

                        const operacaoProducaoId = resultInsertOp;

                        const pad = (n) => String(n).padStart(2, '0');
                        const dataInicioFormatada = `${dataInicioOp.getFullYear()}-${pad(dataInicioOp.getMonth() + 1)}-${pad(dataInicioOp.getDate())}`;
                        const horaInicioFormatada = `${pad(dataInicioOp.getHours())}:${pad(dataInicioOp.getMinutes())}:${pad(dataInicioOp.getSeconds())}`;

                        const dataFimFormatada = `${dataPrevisaoOp.getFullYear()}-${pad(dataPrevisaoOp.getMonth() + 1)}-${pad(dataPrevisaoOp.getDate())}`;
                        const horaFimFormatada = `${pad(dataPrevisaoOp.getHours())}:${pad(dataPrevisaoOp.getMinutes())}:${pad(dataPrevisaoOp.getSeconds())}`;

                        // Insere os detalhes do cronograma e tempo do processo na tabela apontamento_detalhe
                        await dbProducao.query(
                            `INSERT INTO apontamento_detalhe (LIG_ID_OPERACAO, DATA_INICIO, HORA_INICIO, DATA_FIM, HORA_FIM, PRODUCAO, OPERACAO, PRODUZIDO, PERDIDO, DATA_CADASTRO) 
                             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?);`,
                            {
                                replacements: [
                                    operacaoProducaoId,
                                    dataInicioFormatada,
                                    horaInicioFormatada,
                                    dataFimFormatada,
                                    horaFimFormatada,
                                    producaoId,
                                    operacaoId,
                                    dataFormatada
                                ]
                            }
                        );

                        // Insere na tabela apontamento
                        await dbProducao.query(
                            `INSERT INTO apontamento (PRODUCAO, ITEM, COD_BARRAS, OPERACAO, DATA_INICIO, DATA_TERMINO, HORA_INICIO, HORA_TERMINO, TEMPO_PREV, SITUACAO, OPERACAO_PRODUCAO_ID) 
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NAO INICIADA', ?);`,
                            {
                                replacements: [
                                    producaoId,
                                    itemSequencial,
                                    codBarras,
                                    codigoOp,
                                    dataInicioFormatada,
                                    dataFimFormatada,
                                    horaInicioFormatada,
                                    horaFimFormatada,
                                    tempoPrev || '00:01:00',
                                    operacaoProducaoId
                                ]
                            }
                        );

                        itemSequencial++;
                    }

                    // Atualiza a previsão geral da produção com o término do último processo da lista
                    const previsaoFinalOP = formatMySqlDate(correnteInicio);
                    await dbProducao.query(
                        `UPDATE producoes SET PREVISAO = ? WHERE CODIGO = ?;`,
                        { replacements: [previsaoFinalOP, producaoId] }
                    );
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