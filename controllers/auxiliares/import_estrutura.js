const Op = require('sequelize').Op;
const ProdEngenharia = require('../../models/auxiliares/prod_engenharia.js');
const Produto = require('../../models/compra/produto.js');
const helper = require('../../utils/helper.util');
const Marca = require('../../models/geral/marca');
const UnidProd = require('../../models/geral/unid_prod');
const roteiroServico = require('../../services/ppcp/roteiro');
const importacao = require('../../services/ppcp/importacao_estrutura');
const parametrosImportacao = require('../../services/ppcp/importacao_parametros');
const roteiro = require('../ppcp/roteiro');
const dbProducao = require('../../databases/sq_producao');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { mensagem: mensagemPermissao } = require('../../middlewares/permissao_ppcp');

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
                order: [['seq', 'ASC'], ['codigo', 'ASC']],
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

/** Corpo da importação: pedido, produto do pedido e as linhas lidas da planilha. */
async function dadosDaImportacao(req) {
    const body = req.body || {};
    return {
        pedido: Number(helper.verificarDecodificarPk(body.pedido_id)) || 0,
        produto: Number(helper.verificarDecodificarPk(body.produto_pai_id)) || 0,
        itens: body.itens,
        filial: await filiais.condicao(req, 'o.FILIAL'),
        regras: await parametrosImportacao.regras(),
    };
}

/** Permissões que faltam ao usuário para o que a planilha vai mudar: [{ codigo, mensagem }]. */
async function permissoesQueFaltam(req, plano) {
    const faltam = [];
    for (const codigo of importacao.permissoesDoPlano(plano)) {
        if (!await helper.verificarPermissao(codigo, req.userId)) faltam.push({ codigo, mensagem: mensagemPermissao(codigo) });
    }
    return faltam;
}

const erro422 = (res, problemas) => res.status(422).json({ success: false, message: problemas.join('; '), erros: problemas });

/**
 * POST /prod_engenharia/importar/analisar (424.02) — confere a planilha com o cadastro e diz o que a importação vai
 * fazer (produtos novos, estruturas e roteiros substituídos, avisos e problemas), sem gravar nada.
 */
module.exports.analisar = async function(req, res) {
    /* #swagger.tags = ['PPCP - Importador de estruturas']
       #swagger.description = 'Confere a planilha da engenharia com o cadastro, sem gravar. Corpo: { pedido_id, produto_pai_id, itens: [{ code (posição 1, 1.1...), name, codigo, material, unit (UN, MM ou M2), qty, operacoes: [{ name, tempo, recurso }] }] }. Responde pode_gravar, problemas, avisos, permissoes (as que faltam ao usuário), linhas, novos (produtos a criar, com tipo e nível conforme os parâmetros), rotulos (nomes das identificações e unidade do peso), estruturas e roteiros (situacao igual, criar ou substituir, com antes e depois). Permissão 424.02.' */
    try {
        const plano = await importacao.planejar(await dadosDaImportacao(req));
        res.json({
            success: true, produto: plano.produto ? { ...plano.produto, codigo: helper.verificarCodificarPk(plano.produto.codigo) } : null,
            pode_gravar: !plano.problemas.length, problemas: plano.problemas, avisos: plano.avisos, permissoes: await permissoesQueFaltam(req, plano),
            linhas: plano.linhas.map((l) => ({
                code: l.code, descricao: l.descricao, novo: l.novo, codigo: l.codigo ? helper.verificarCodificarPk(l.codigo) : '', num_original: l.num_original,
                quantidade: l.quantidade, unidade: l.unidade,
                operacoes: l.operacoes.map((o) => ({ descricao: o.descricao, celula: o.celula, celula_nome: o.celula_nome || '', tempo: o.tempo, sem_tempo: o.semTempo })),
            })),
            novos: plano.novos.map((n) => ({
                code: n.code, descricao: n.descricao, num_original: n.num_original, num_fabricante: n.num_fabricante, outro_cod: n.outro_cod || '', unidade: n.unidade, peso: n.peso,
                tipo: n.tipo === 7 ? 'Produto acabado' : 'Matéria-prima', nivel: n.nivel || '',
            })),
            rotulos: plano.regras ? { identificacao_1: plano.regras.rotulo_identificacao_1, identificacao_2: plano.regras.rotulo_identificacao_2, peso_unidade: plano.regras.peso_unidade } : {},
            estruturas: plano.estruturas.map((e) => ({
                code: e.code, descricao: e.descricao, situacao: e.igual ? 'igual' : (e.antes.length ? 'substituir' : 'criar'),
                antes: e.antes.map((l) => ({ descricao: l.descricao, quantidade: l.quantidade })), depois: e.linhas.map((l) => ({ descricao: l.descricao, quantidade: l.quantidade, unidade: l.unidade })),
            })),
            roteiros: plano.roteiros.map((r) => ({
                code: r.code, descricao: r.descricao, situacao: r.igual ? 'igual' : (r.antes.length ? 'substituir' : 'criar'),
                antes: r.antes.map((e) => ({ descricao: e.descricao, tempo: e.tempo })), depois: r.linhas.map((e) => ({ descricao: e.descricao, tempo: e.tempo })),
            })),
        });
    } catch (erro) {
        console.error('[IMPORTADOR API] Erro ao analisar a planilha:', erro);
        res.status(500).json({ success: false, message: 'Não foi possível conferir a planilha com o cadastro agora. Tente de novo.' });
    }
};

/**
 * POST /prod_engenharia/importar (424.02, mais 009.02 para criar produtos e 009.03 para mudar os que já existem) —
 * grava produtos, estruturas e roteiros numa transação só: se algo falhar, nada fica gravado.
 */
module.exports.importar = async function(req, res) {
    /* #swagger.tags = ['PPCP - Importador de estruturas']
       #swagger.description = 'Grava os produtos novos, as estruturas e os roteiros da planilha, tudo ou nada. Mesmo corpo de /prod_engenharia/importar/analisar. A linha 1 é sempre o produto do pedido e o custo médio não muda. Responde produto, produtos_criados, estruturas e roteiros (quantidades) e avisos. Erros: 403 (sem 009.02 para criar produtos ou 009.03 para mudar os cadastrados), 422 (erros da planilha). Permissão 424.02.' */
    try {
        const dados = await dadosDaImportacao(req);
        // O primeiro plano diz quais produtos travar; ele é refeito com os produtos travados: vale o cadastro de agora
        const previa = await importacao.planejar(dados);
        if (previa.problemas.length) return erro422(res, previa.problemas);
        const r = await dbProducao.transaction(async (transaction) => {
            await importacao.travar(previa, transaction);
            const plano = await importacao.planejar(dados, transaction);
            if (plano.problemas.length) return { problemas: plano.problemas };
            const faltam = await permissoesQueFaltam(req, plano);
            if (faltam.length) return { faltam };
            return { avisos: plano.avisos, ...await importacao.gravar(plano, transaction, req, roteiro.salvarRoteiroImportado) };
        });
        if (r.problemas) return erro422(res, r.problemas);
        if (r.faltam) return res.status(403).json({ success: false, message: r.faltam.map((f) => f.mensagem).join('<br><br>') });
        for (const log of r.logs) await auditoria.registrar(req, log);
        res.json({
            success: true, message: 'Estrutura importada com sucesso.', produto: helper.verificarCodificarPk(r.produto), avisos: r.avisos,
            produtos_criados: r.criados.map((p) => ({ codigo: helper.verificarCodificarPk(p.codigo), descricao: p.descricao })), estruturas: r.estruturas, roteiros: r.roteiros,
        });
    } catch (erro) {
        console.error('[IMPORTADOR API] Erro ao importar estrutura:', erro);
        res.status(500).json({ success: false, message: 'A importação não foi concluída e nada foi gravado. Tente de novo; se continuar, avise o suporte.' });
    }
};
