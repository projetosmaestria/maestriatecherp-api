const Op = require('sequelize').Op;
const Produto = require('../../models/compra/produto.js');
const helper = require('../../utils/helper.util');
const ProdEngenharia = require('../../models/auxiliares/prod_engenharia.js');
const filiais = require('../../utils/filiais_usuario');
const parametrosCliente = require('../../utils/parametros_cliente');
const roteiroServico = require('../../services/ppcp/roteiro');

// Situação (S/N) dos cadastros auxiliares (coluna ATIVO de scripts_banco/script_ppcp_cadastros_ativo_indices.sql).
// As listas trazem todos com ATIVO: a tela mostra os já gravados e oferece só os ativos para novos vínculos.
const ativoDe = async (tabela) => ((await roteiroServico.temColuna(tabela, 'ATIVO')) ? "IF(ATIVO = 'N', 'N', 'S')" : "'S'");

// Lista todas as células de trabalho disponíveis na tabela celulas_trab
module.exports.listarCelulas = async function(req, res) {
    try {
        const dbProducao = require('../../databases/sq_producao');
        const [celulas] = await dbProducao.query(
            `SELECT CODIGO, NOME, ${await ativoDe('celulas_trab')} ATIVO FROM celulas_trab ORDER BY NOME ASC;`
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
            `SELECT CODIGO, DESCRICAO, CELULA_TRAB, ${await ativoDe('maquinas')} ATIVO FROM maquinas ORDER BY DESCRICAO ASC;`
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
            `SELECT CODIGO, NOME, TIPO, COD_TIPO, ${await ativoDe('recursos')} ATIVO FROM recursos ORDER BY NOME ASC;`
        );
        res.json({ success: true, data: recursos || [] });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Erro ao listar recursos.', error: err.message });
    }
};

// A troca de célula de uma etapa do roteiro (/prod_engenharia/celula_item) fica em controllers/ppcp/roteiro.js (trocarCelulaEtapa)

/*
 * POST /prod_engenharia/gerar_op (424.02) — Gerador de OPs, a segunda forma de criar ordens de produção (a primeira é o
 * formulário PPCP > Ordens de produção > Nova ordem). Cada produto marcado na árvore do pedido vira uma entrada do serviço
 * único services/ppcp/ordem_producao.js (montar + criar), com as mesmas regras, mensagens e auditoria da tela; todas as
 * OPs numa transação só (se uma for recusada, nenhuma é gravada e a tela recebe o motivo).
 *   corpo: { pedidoId, produtos: [{ produtoId, itemId, sequencia, quantidade, data_inicio, data_fim, roteiro_id | roteiro,
 *            setor, operacoes: [{ etapa, time, celula, recurso, data_inicio, data_fim }], componentesCustom: [{ subprodutoId, quantidade }] }] }
 * Empresa: a do pedido (sem pedido, a do login), liberada para o usuário. Responsável: o usuário. Componentes: a estrutura
 * (1º nível) × quantidade, com a quantidade ajustada na árvore; setor = o informado ou o do roteiro. Operações: as etapas
 * do roteiro com o tempo, a célula, o recurso e as datas editados (casados pelo código da etapa); sem valor, o da etapa
 * (recurso/célula vazios ficam 0, sem vínculo). O pedido entra em ped_prod com o item (SEQUENCIA, como o desktop).
 */
module.exports.gerarOrdemProducao = async function(req, res) {
    const { pedidoId, produtos } = req.body;
    if (!produtos || !Array.isArray(produtos) || produtos.length === 0) {
        return res.status(400).json({ success: false, message: "Lista de produtos para produção vazia." });
    }
    const servico = require('../../services/ppcp/ordem_producao');
    const dbProducao = require('../../databases/sq_producao');
    const dbPrincipal = require('../../databases/sq_principal');
    const dec_pedido_id = pedidoId ? Number(helper.verificarDecodificarPk(pedidoId)) || null : null;

    try {
        // Empresa: a do pedido de origem (sem pedido, a empresa do login), que precisa estar liberada para o usuário
        let filial = null;
        if (dec_pedido_id) {
            const [pedido] = await dbPrincipal.query('SELECT FILIAL FROM cad_orca WHERE CODIGO = ? LIMIT 1;', { replacements: [dec_pedido_id] });
            if (!pedido || !pedido.length) return res.status(404).json({ success: false, message: 'Pedido não encontrado.' });
            filial = Number(pedido[0].FILIAL);
        } else {
            const empresa = await parametrosCliente.empresaDoLogin();
            filial = empresa ? Number(empresa.filial) : null;
        }
        if (!filial || !(await filiais.liberada(req, filial))) {
            return res.status(403).json({ success: false, message: 'A empresa do pedido não está liberada para você (Cadastros &gt; Colaboradores &gt; Liberação de filial).' });
        }

        // Entradas do serviço (lidas fora da transação: só consultas)
        const entradas = [];
        for (const item of produtos) {
            const produto = Number(helper.verificarDecodificarPk(item.produtoId)) || 0;
            const quantidade = parseFloat(item.quantidade) || 1;
            const info = produto ? await Produto.findOne({ where: { codigo: produto }, attributes: ['codigo', 'descricao'], raw: true }) : null;
            const nome = info ? String(info.descricao || '').trim() : `Produto ${item.produtoId}`;

            // Roteiro: o escolhido na tela (roteiro_id) ou o número do roteiro do produto (legado); sem escolha, a regra do serviço de roteiro
            let roteiroId = item.roteiro_id ? Number(helper.verificarDecodificarPk(item.roteiro_id)) || 0 : 0;
            let roteiro = null;
            try {
                roteiro = await roteiroServico.roteiroDoProduto(produto, { roteiroId, numero: item.roteiro });
                if (roteiro) roteiroId = Number(roteiro.codigo);
            } catch (erroRoteiro) {
                if (!(erroRoteiro instanceof roteiroServico.ErroRoteiro)) throw erroRoteiro;
                // O serviço repete a conferência e devolve a mensagem (422)
            }

            // Operações: etapas do roteiro com o que foi editado no gerador, casado pelo código da etapa (sem o código, pela posição)
            let operacoes;
            if (roteiro) {
                const etapas = await roteiroServico.etapasDoRoteiro(roteiro.codigo);
                const editadas = new Map();
                (Array.isArray(item.operacoes) ? item.operacoes : []).forEach((op, idx) => {
                    const etapa = Number(op.etapa) || 0;
                    const alvo = etapa ? (etapas.some((e) => Number(e.codigo) === etapa) ? etapa : null) : (etapas[idx] ? Number(etapas[idx].codigo) : null);
                    if (alvo) editadas.set(alvo, op);
                });
                operacoes = etapas.map((e) => {
                    const op = editadas.get(Number(e.codigo)) || {};
                    return {
                        etapa: Number(e.codigo),
                        tempo: op.time || undefined,
                        recurso: Number(op.recurso) ? Number(op.recurso) : undefined,
                        celula: Number(op.celula) ? Number(op.celula) : undefined,
                        data_inicio: op.data_inicio || undefined,
                        data_fim: op.data_fim || undefined,
                    };
                });
            }
            const primeiraData = operacoes && operacoes[0] && operacoes[0].data_inicio;

            // Componentes: estrutura (1º nível) × quantidade, com a quantidade ajustada na árvore; setor informado ou o do roteiro
            const estrutura = produto ? await ProdEngenharia.findAll({ where: { produto }, order: [['seq', 'ASC']], raw: true }) : [];
            const setor = Number(item.setor) || (roteiro ? Number(roteiro.setor) || 0 : 0);
            // Componente repetido na estrutura: cada linha usa a sua quantidade, na ordem da árvore
            const ajustados = Array.isArray(item.componentesCustom) ? [...item.componentesCustom] : [];
            const componentes = estrutura.map((comp) => {
                let q = parseFloat(comp.quantidade || 0) * quantidade;
                const posicao = ajustados.findIndex((c) => String(c.subprodutoId) === String(helper.verificarCodificarPk(comp.subproduto)));
                const custom = posicao >= 0 ? ajustados.splice(posicao, 1)[0] : null;
                if (custom && typeof custom.quantidade !== 'undefined') q = parseFloat(custom.quantidade);
                return { produto: comp.subproduto, quantidade: q, setor };
            });

            // Pedido de origem: item pela SEQUENCIA do pedido (como o desktop); o gerador envia o código do item (pro_orca.CODIGO)
            const pedidos = [];
            if (dec_pedido_id) {
                let sequencia = Number(item.sequencia) || 0;
                const itemId = item.itemId ? Number(helper.verificarDecodificarPk(item.itemId)) || 0 : 0;
                if (itemId) {
                    const [linha] = await dbPrincipal.query('SELECT SEQUENCIA FROM pro_orca WHERE CODIGO = ? AND ORCAMENTO = ? LIMIT 1;', { replacements: [itemId, dec_pedido_id] });
                    if (linha && linha.length) sequencia = Number(linha[0].SEQUENCIA) || sequencia;
                }
                pedidos.push({ pedido: dec_pedido_id, item: sequencia || null, quantidade });
            }

            entradas.push({
                nome,
                entrada: {
                    produto, quantidade, filial, roteiro_id: roteiroId || undefined,
                    inicio: primeiraData || item.data_inicio || servico.formatarDataHora(new Date()),
                    operacoes, componentes, pedidos,
                },
                roteiro,
            });
        }

        // Tudo numa transação: se uma OP for recusada, nenhuma é gravada e a tela recebe o motivo
        const geradas = [];
        await dbProducao.transaction(async (transaction) => {
            // Valida todos os produtos antes de gravar: a tela recebe os problemas de todos de uma vez
            const planos = [];
            const recusas = [];
            for (const item of entradas) {
                try {
                    planos.push({ ...item, plano: await servico.montar(item.entrada, { req, origem: 'gerador', transaction, prefixoMensagem: item.nome }) });
                } catch (erro) {
                    if (!(erro instanceof servico.ErroOrdem) || erro.status === 403) throw erro;
                    recusas.push(erro);
                }
            }
            if (recusas.length) {
                const status = recusas.some((r) => r.status === 409) ? 409 : recusas[0].status;
                throw new servico.ErroOrdem(status, recusas.map((r) => r.message).join(' '), recusas.flatMap((r) => r.problemas));
            }
            for (const { nome, entrada, roteiro, plano } of planos) {
                const r = await servico.criar(plano, { transaction });
                geradas.push({
                    producaoId: r.codigo, codProducao: r.codProducao, produtoId: helper.verificarCodificarPk(entrada.produto), descricao: nome, quantidade: plano.quantidade,
                    roteiro: plano.roteiro ? { numero: plano.roteiro.numero, origem: plano.roteiro.origem, grupo: plano.roteiro.grupo || '' } : (roteiro ? { numero: roteiro.numero, origem: roteiro.origem, grupo: '' } : null),
                });
            }
        });
        for (const g of geradas) {
            await servico.auditar(req, { codigo: g.producaoId, acao: 'I', descricao: dec_pedido_id ? `Gerador de OPs, pedido ${dec_pedido_id}` : 'Gerador de OPs' });
        }
        res.json({ success: true, message: "Ordens de produção geradas com sucesso.", data: geradas });
    } catch (error) {
        const servico = require('../../services/ppcp/ordem_producao');
        if (error instanceof servico.ErroOrdem) {
            return res.status(error.status).json({ success: false, message: error.status === 403 ? error.message : `Nenhuma OP foi gerada. ${error.message}`, erros: error.problemas });
        }
        console.error("[GERADOR DE OPs] Erro ao gerar ordens de produção:", error);
        res.status(500).json({ success: false, message: "Erro interno ao gerar ordens de produção. Nenhuma OP foi gerada.", error: error.message });
    }
};
