const Op = require('sequelize').Op;
const ProdEngenharia = require('../../models/auxiliares/prod_engenharia.js');
const Produto = require('../../models/compra/produto.js');
const servicoPrecos = require('../../services/precos');
const helper = require('../../utils/helper.util');
const Grupo = require('../../models/geral/grupo');
const Subgrupo = require('../../models/geral/subgrupo');
const Marca = require('../../models/geral/marca');
const Categoria = require('../../models/geral/categoria');
const ClassFiscal = require('../../models/geral/class_fiscal');
const UnidProd = require('../../models/geral/unid_prod');
const UnidadeMedida = require('../../models/compra/unidade_medida');
const Setor = require('../../models/compra/setor');
const ProdutoSetor = require('../../models/compra/produto_setor');
const operacoesController = require('../ppcp/operacoes');
const roteiroServico = require('../../services/ppcp/roteiro');

// Etapas do roteiro no formato da árvore do Gerador de OPs (itemoperacaoId = código da etapa, usado para casar as
// operações editadas na geração)
function etapasParaArvore(itens) {
    return itens.map((it, idx) => ({
        itemoperacaoId: it.codigo,
        seq: String((idx + 1) * 10),
        name: it.descricao || '',
        time: it.tempo_prev || '',
        setup: it.setup || '00:00:00',
        resource: it.cod_recurso ? String(it.cod_recurso) : '',
        cod_celula_ter: it.cod_celula_ter || null,
        cod_maquina: it.cod_maquina || null
    }));
}

// Roteiro no formato da tela: código codificado, número, origem (produto/grupo), grupo, padrão, setor, etapas e tempo
function roteiroParaArvore(r) {
    if (!r) return null;
    return {
        codigo: helper.verificarCodificarPk(r.codigo), numero: Number(r.numero), origem: r.origem, padrao: !!r.padrao,
        grupo: r.grupo ? r.grupo.nome : '', grupo_ativo: r.grupo ? r.grupo.ativo : true,
        setor: r.setor_nome || '', etapas: Number(r.etapas) || 0, tempo_total: r.tempo_total || '00:00:00',
    };
}

/*
 * Roteiro de produção sugerido para o produto e as etapas dele: o roteiro do produto (padrão ou o de menor número)
 * ou, se o produto não tem roteiro próprio, o do grupo do produto (padrão do grupo ou o de menor número) — a mesma
 * regra da geração da OP (services/ppcp/roteiro.js). roteiros = alternativas para "Trocar roteiro".
 */
async function obterRoteiroProduto(prodId) {
    try {
        const roteiro = await roteiroServico.roteiroDoProduto(prodId);
        if (roteiro) {
            const itens = await roteiroServico.etapasDoRoteiro(roteiro.codigo);
            return {
                operations: etapasParaArvore(itens || []),
                roteiro: roteiroParaArvore(roteiro),
                roteiros: roteiro.alternativas.map(roteiroParaArvore),
            };
        }
    } catch (err) {
        console.error(`[ARVORE API] Erro ao obter o roteiro do produto ID ${prodId}:`, err);
    }
    return { operations: [], roteiro: null, roteiros: [] };
}

/**
 * GET /prod_engenharia/roteiro/:roteiroId/etapas?produto= — etapas de outro roteiro para o "Trocar roteiro" do
 * Gerador de OPs. O roteiro precisa ser do produto ou do grupo do produto (422 se não for).
 */
module.exports.etapasRoteiro = async function(req, res) {
    try {
        const produto = Number(helper.verificarDecodificarPk(req.query.produto)) || 0;
        const roteiroId = Number(helper.verificarDecodificarPk(req.params.roteiroId)) || 0;
        if (!produto || !roteiroId) return res.status(422).json({ success: false, message: 'Informe o produto e o roteiro.' });
        const roteiro = await roteiroServico.roteiroDoProduto(produto, { roteiroId });
        if (!roteiro) return res.status(404).json({ success: false, message: 'Roteiro não encontrado.' });
        const itens = await roteiroServico.etapasDoRoteiro(roteiro.codigo);
        res.json({ success: true, operations: etapasParaArvore(itens || []), roteiro: roteiroParaArvore(roteiro), roteiros: roteiro.alternativas.map(roteiroParaArvore) });
    } catch (erro) {
        if (erro instanceof roteiroServico.ErroRoteiro) return res.status(422).json({ success: false, message: erro.message });
        console.error('[ARVORE API] Erro ao trocar o roteiro:', erro);
        res.status(500).json({ success: false, message: 'Erro ao carregar as etapas do roteiro.' });
    }
};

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
            
            const marcaIds = [...new Set(produtosInfo.map(p => p.marca_id).filter(id => id && id > 0))];
            const marcasInfo = await Marca.findAll({
                where: { codigo: { [Op.in]: marcaIds } },
                raw: true
            });
            const marcasMap = {};
            for (const marca of marcasInfo) {
                marcasMap[marca.codigo] = marca.descricao;
            }

            const produtosMap = {};
            for (const prod of produtosInfo) {
                prod.marca_nome = marcasMap[prod.marca_id] || '';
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
                    marca_nome: prodDetails.marca_nome || '',
                    unit: siglaUnid,
                    qty: subQty * parentQty,
                    qty_unitaria: subQty,
                    codigo_sax: helper.verificarCodificarPk(subId),
                    num_original: prodDetails.num_original || '',
                    expanded: true,
                    checked: true,
                    operations: [],
                    children: []
                };
                const roteiroNo = await obterRoteiroProduto(subId);
                node.operations = roteiroNo.operations;
                node.roteiro = roteiroNo.roteiro;
                node.roteiros = roteiroNo.roteiros;
                
                node.children = await construirArvore(subId, node.qty, novosVisitados);
                nos.push(node);
            }
            
            return nos;
        }
        
        const arvore = await construirArvore(produtoId, 1);
        const raiz = await obterRoteiroProduto(produtoId);

        res.json({ success: true, data: arvore, operations: raiz.operations, roteiro: raiz.roteiro, roteiros: raiz.roteiros });
        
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

            // 1. Busca por código de registro original (num_original) usando o código extraído da descrição (se houver)
            if (!produtoId && codExtraido) {
                const prodExistenteOrig = await Produto.findOne({ where: { num_original: String(codExtraido).trim() } });
                if (prodExistenteOrig) {
                    produtoId = helper.verificarDecodificarPk(prodExistenteOrig.codigo);
                }
            }

            // 2. Se não achou, busca por código de registro original (num_original) usando o valor da coluna Código da planilha
            if (!produtoId && codOriginalBusca !== '') {
                const prodExistenteOrig2 = await Produto.findOne({ where: { num_original: codOriginalBusca } });
                if (prodExistenteOrig2) {
                    produtoId = helper.verificarDecodificarPk(prodExistenteOrig2.codigo);
                }
            }

            // 3. Se não encontrou, busca pelo código Sax (num_fabricante) usando o código extraído da descrição
            if (!produtoId && codExtraido) {
                const prodExistenteFab = await Produto.findOne({ where: { num_fabricante: String(codExtraido).trim() } });
                if (prodExistenteFab) {
                    produtoId = helper.verificarDecodificarPk(prodExistenteFab.codigo);
                }
            }

            // 4. Se não encontrou, tenta buscar pela chave primária (codigo) usando o código extraído da descrição
            if (!produtoId && codExtraido) {
                let dec_codigo_sax = codExtraido;
                if (isNaN(dec_codigo_sax)) {
                    dec_codigo_sax = helper.verificarDecodificarPk(dec_codigo_sax);
                } else {
                    dec_codigo_sax = parseInt(dec_codigo_sax, 10);
                }
                if (dec_codigo_sax) {
                    const prodExistenteSax = await Produto.findOne({ where: { codigo: dec_codigo_sax } });
                    if (prodExistenteSax) {
                        produtoId = helper.verificarDecodificarPk(prodExistenteSax.codigo);
                    }
                }
            }

            // 5. Se não encontrou, tenta buscar pela chave primária (codigo) usando a coluna Código da planilha
            if (!produtoId && codOriginalBusca !== '') {
                let dec_codigo_original = codOriginalBusca;
                if (isNaN(dec_codigo_original)) {
                    dec_codigo_original = helper.verificarDecodificarPk(dec_codigo_original);
                } else {
                    dec_codigo_original = parseInt(dec_codigo_original, 10);
                }
                if (dec_codigo_original) {
                    const prodExistenteSax2 = await Produto.findOne({ where: { codigo: dec_codigo_original } });
                    if (prodExistenteSax2) {
                        produtoId = helper.verificarDecodificarPk(prodExistenteSax2.codigo);
                    }
                }
            }

            // 6. Se for a raiz (code === "1") e ainda não encontramos o produto na planilha
            if (!produtoId && item.code === "1") {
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

                    // Processa a marca do produto se informada
                    let marcaId = defaultMarca;
                    if (item.marca && item.marca.trim() !== '') {
                        // Extrai o código e a descrição da marca
                        const matchMarca = item.marca.trim().match(/^([0-9]+)\s*-\s*(.*)$/);
                        if (matchMarca) {
                            const codMarca = parseInt(matchMarca[1].trim(), 10);
                            const descMarca = matchMarca[2].trim();
                            if (!isNaN(codMarca)) {
                                // Verifica se a marca já existe no banco
                                const marcaExistente = await Marca.findOne({ where: { codigo: codMarca } });
                                if (marcaExistente) {
                                    marcaId = codMarca;
                                } else {
                                    // Cadastra a nova marca se não existir
                                    await Marca.create({
                                        codigo: codMarca,
                                        descricao: descMarca,
                                        ativo: 'S',
                                        data_cadastro: dataAtual
                                    });
                                    marcaId = codMarca;
                                }
                            }
                        }
                    }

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
                        marca_id: marcaId,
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

                    // --- VINCULO DE PRODUTO AOS SETORES (prod_setor) ---
                    const todosSetores = await Setor.findAll({ attributes: ['codigo'], raw: true });
                    const insertsProdSetor = todosSetores.map(s => {
                        const rawCodigo = s.codigo;
                        const codigoSetor = isNaN(rawCodigo) ? helper.verificarDecodificarPk(rawCodigo) : parseInt(rawCodigo, 10);
                        return {
                            setor: codigoSetor,
                            produto: produtoId,
                            id_unid_prod: codUnid,
                            estoque: 0,
                            local_produto: '',
                            fator_qtde: 1,
                            estoque_minimo: 0
                        };
                    });
                    if (insertsProdSetor.length > 0) {
                        await ProdutoSetor.bulkCreate(insertsProdSetor);
                    }
                }
            }
            
            // Salva o ID do produto para este código hierárquico
            mapaCodigos[item.code] = produtoId;

            // --- DELEGANDO CADASTRO DE ROTEIRO E ETAPAS ---
            // Só cria o roteiro se possuir etapas preenchidas na planilha
            if (item.etapas_adicionais && Array.isArray(item.etapas_adicionais) && item.etapas_adicionais.length > 0) {
                await operacoesController.salvarRoteiroEItens(produtoId, item.etapas_adicionais, req);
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
                const childId = mapaCodigos[child.code];
                if (childId) {
                    await ProdEngenharia.create({
                        produto: paiProdutoId,
                        seq: seq,
                        subproduto: childId,
                        quantidade: parseFloat(child.qty) || 1,
                        sincronizado: 0,
                        perda: 0,
                        origem: 'ESTRUTURA'
                    });
                    seq += 10;
                }
            }
        }

        // 5. Calcular e atualizar custo_medio dos produtos pai (bottom-up)
        // Percorre os pais do nível mais profundo para o mais raso,
        // somando: custo_medio_filho × quantidade para cada filho direto
        for (const paiCode of niveisOrdenados) {
            const filhos = relacoesEngenharia[paiCode];
            const paiProdutoId = mapaCodigos[paiCode];

            if (!paiProdutoId) continue;

            let custoMedioPai = 0;
            for (const child of filhos) {
                const childId = mapaCodigos[child.code];
                if (!childId) continue;

                const prodFilho = await Produto.findOne({
                    where: { codigo: childId },
                    attributes: ['custo_medio'],
                    raw: true
                });

                const custoMedioFilho = prodFilho ? parseFloat(prodFilho.custo_medio || 0) : 0;
                const qtd = parseFloat(child.qty) || 1;
                custoMedioPai += custoMedioFilho * qtd;
            }

            // Atualiza o custo médio do produto pai com o total calculado a partir dos filhos
            // Custo pelo serviço único de preços (services/precos)
            await require('../../databases/sq_principal').transaction((transaction) =>
                servicoPrecos.gravarCusto({ produto: paiProdutoId, custoMedio: parseFloat(custoMedioPai.toFixed(6)) }, { transaction, origem: 'IMPORTACAO' }));
        }

        res.json({
            success: true,
            message: "Estrutura importada com sucesso.",
            data: mapaCodigos
        });
    } catch (error) {
        console.error("[IMPORTADOR API] Erro ao importar estrutura:", error);
        res.status(500).json({
            success: false,
            message: "Erro interno no servidor ao importar estrutura.",
            error: error.message
        });
    }
};
