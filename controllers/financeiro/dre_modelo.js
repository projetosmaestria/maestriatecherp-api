const { Op, QueryTypes } = require('sequelize');
const dbFinanceiro = require('../../databases/sq_financeiro');
const DreModelo = require('../../models/financeiro/dre_modelo');
const DreModeloBloco = require('../../models/financeiro/dre_modelo_bloco');
const DreModeloBlocoConta = require('../../models/financeiro/dre_modelo_bloco_conta');
const DreModeloBlocoFormula = require('../../models/financeiro/dre_modelo_bloco_formula');
const DreVariavel = require('../../models/financeiro/dre_variavel');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');

// Permissões de Parâmetros > Colaboradores > Configurar Permissões > Financeiro > Movimentação > 1005 - Modelos de DRE
// (a consulta não é barrada: a lista de modelos também é usada pelo relatório DRE Gerencial)
const PERMISSAO_NOVO = '1005.02';
const PERMISSAO_ALTERAR = '1005.03';
const PERMISSAO_EXCLUIR = '1005.04';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; 1005 - Modelos de DRE';

function semPermissao(res, acao, funcao) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao} modelos de DRE.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
    });
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
    tabela: 'dre_modelo',
    entidade: 'Modelo de DRE',
    rotulos: { nome: 'Nome do modelo', descricao: 'Descrição / Finalidade', ativo: 'Cadastro ativo', blocos: 'Estrutura e blocos do DRE' },
};
const TIPOS_BLOCO = { contas: 'Contas', variavel: 'Variável', formula: 'Fórmula' };

// Modelo com os blocos em texto (um por linha da estrutura), para comparar antes e depois
async function modeloParaLog(codigo) {
    try {
        return await lerModeloParaLog(codigo);
    } catch (e) {
        console.error('Auditoria: falha ao ler o modelo de DRE', codigo, e);
        return null;
    }
}

async function lerModeloParaLog(codigo) {
    const modelo = await DreModelo.findOne({ where: { codigo } });
    if (!modelo) return null;
    const blocos = await DreModeloBloco.findAll({
        where: { dre_modelo_id: codigo },
        order: [['ordem', 'ASC']],
        include: [
            { model: DreModeloBlocoConta, as: 'contas_rel' },
            { model: DreModeloBlocoFormula, as: 'formula_rel' },
            { model: DreVariavel, as: 'variavel' }
        ]
    });
    const dados = modelo.get({ plain: true });
    dados.blocos = blocos.map((b) => {
        let detalhe = '';
        if (b.tipo === 'contas') detalhe = 'contas ' + (b.contas_rel || []).map((c) => c.cod_contabil).join(', ');
        else if (b.tipo === 'variavel') detalhe = 'variável ' + (b.variavel ? b.variavel.identificador : b.variavel_id);
        else if (b.tipo === 'formula') detalhe = (b.formula_rel || []).map((f) => `${f.operador}${f.bloco_ordem}`).join(' ');
        return `${b.ordem}. ${b.nome} (${TIPOS_BLOCO[b.tipo] || b.tipo}, sinal ${b.sinal}${b.destaque === 'S' ? ', destaque' : ''}) ${detalhe}`.trim();
    }).join('; ');
    delete dados.data_cadastro;
    return dados;
}

// Confere os blocos enviados; devolve a lista de problemas (resposta 422)
async function validarBlocos(blocos) {
    const problemas = [];
    if (!Array.isArray(blocos)) return problemas;
    const ordens = new Set();
    for (let i = 0; i < blocos.length; i++) {
        const b = blocos[i] || {};
        const ordem = parseInt(b.ordem, 10) || (i + 1);
        if (ordens.has(ordem)) problemas.push(`Há mais de um bloco na posição ${ordem}`);
        ordens.add(ordem);
        const tipo = b.tipo || 'contas';
        if (!TIPOS_BLOCO[tipo]) problemas.push(`Bloco ${ordem}: tipo inválido`);
        if (tipo === 'variavel') {
            const variavel = b.variavel_id ? await DreVariavel.findOne({ where: { codigo: parseInt(b.variavel_id, 10) || 0 } }) : null;
            if (!variavel) problemas.push(`Bloco ${ordem}: selecione uma variável cadastrada`);
        }
        if (tipo === 'contas' && Array.isArray(b.contas) && b.contas.length) {
            // Contas do plano financeiro (outro banco, sem chave estrangeira): confere os códigos enviados
            const codigos = [...new Set(b.contas.map((c) => String(c).trim()))];
            const existentes = await dbFinanceiro.query(
                `SELECT COD_CONTABIL FROM \`${bancoEmpresa.prefixo()}_principal\`.plano_financeiro WHERE COD_CONTABIL IN (:codigos)`,
                { replacements: { codigos }, type: QueryTypes.SELECT }
            );
            const achados = new Set(existentes.map((e) => String(e.COD_CONTABIL).trim()));
            const faltando = codigos.filter((c) => !achados.has(c));
            if (faltando.length) problemas.push(`Bloco ${ordem}: conta(s) inexistente(s) no plano financeiro: ${faltando.join(', ')}`);
        }
        if (tipo === 'formula' && Array.isArray(b.formula)) {
            const total = blocos.length;
            b.formula.forEach((f) => {
                const ref = parseInt(f && f.bloco_ordem, 10);
                if (!ref || ref < 1 || ref > total) problemas.push(`Bloco ${ordem}: a fórmula usa um bloco que não existe (${f && f.bloco_ordem})`);
            });
        }
    }
    return problemas;
}

/**
 * Formata um registro de bloco para a estrutura consumida pelo front-end
 */
function formatarBlocoParaFront(bloco, contas = [], formula = []) {
    let contasList = [];
    if (contas && contas.length > 0) {
        contasList = contas.map(c => c.cod_contabil || c.COD_CONTABIL);
    } else if (bloco.contas) {
        try {
            contasList = typeof bloco.contas === 'string' ? JSON.parse(bloco.contas) : bloco.contas;
        } catch (e) {
            contasList = [];
        }
    }

    let formulaList = [];
    if (formula && formula.length > 0) {
        formulaList = formula.map(f => ({
            bloco_ordem: f.bloco_ordem || f.BLOCO_ORDEM,
            operador: f.operador || f.OPERADOR || '+'
        }));
    } else if (bloco.formula) {
        try {
            formulaList = typeof bloco.formula === 'string' ? JSON.parse(bloco.formula) : bloco.formula;
        } catch (e) {
            formulaList = [];
        }
    }

    return {
        codigo: bloco.codigo,
        ordem: bloco.ordem,
        nome: bloco.nome,
        tipo: bloco.tipo,
        sinal: bloco.sinal || '+',
        destaque: bloco.destaque === 'S',
        variavel_id: bloco.variavel_id || null,
        variavel_identificador: bloco.variavel ? bloco.variavel.identificador : null,
        variavel_nome: bloco.variavel ? bloco.variavel.nome : null,
        contas: contasList,
        formula: formulaList
    };
}

module.exports.index = async function (req, res) {
    try {
        let offset = 0;
        if (typeof req.query.offset !== 'undefined') {
            offset = parseInt(req.query.offset, 10) || 0;
        }

        let limit = 100;
        if (typeof req.query.limit !== 'undefined') {
            limit = parseInt(req.query.limit, 10);
        }

        let campo = "codigo";
        let ordem = "desc";
        if (typeof req.query.ordem !== 'undefined') {
            try {
                const req_ordem = JSON.parse(req.query.ordem);
                if (req_ordem && req_ordem[0] && req_ordem[0].campo) {
                    campo = req_ordem[0].campo;
                }
                if (req_ordem && req_ordem[0] && req_ordem[0].ordem) {
                    ordem = req_ordem[0].ordem;
                }
            } catch (e) {
                // Mantém ordenação padrão
            }
        }

        let where = [];
        where = helper.tratarBuscaTextoOuCodigo(req.query.texto, ['codigo', 'nome', 'descricao'], where);

        if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial !== '') ||
            (typeof req.query.data_final !== 'undefined' && req.query.data_final !== '')) {
            if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial !== '') {
                where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial} 00:00:00` } } });
            }
            if (typeof req.query.data_final !== 'undefined' && req.query.data_final !== '') {
                where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final} 23:59:59` } } });
            }
        }

        if (typeof req.query.ativo !== 'undefined' && req.query.ativo !== '') {
            where.push({ ativo: `${req.query.ativo}` });
        }

        let order_obj = [[campo, ordem]];
        let modelos = null;

        if (limit === -1) {
            modelos = await DreModelo.findAll({ where: where, order: order_obj });
        } else {
            modelos = await DreModelo.findAll({ where: where, offset: offset, limit: limit, order: order_obj });
        }

        const total = await DreModelo.count({ where: where });
        return res.json({ total: total, data: modelos });

    } catch (error) {
        console.error("Erro ao listar modelos de DRE:", error);
        return res.status(500).json({ error: "Erro ao listar modelos de DRE", message: error.message });
    }
};

module.exports.read = async function (req, res) {
    try {
        const codigo = helper.verificarDecodificarPk(req.params.id);
        const modelo = await DreModelo.findOne({
            where: { codigo: codigo }
        });

        if (!modelo) {
            return res.status(404).json({ message: `Modelo de DRE #${req.params.id} não encontrado.` });
        }

        // Busca blocos ordenados por ordem ASC com suas contas e formulas relacionadas
        const blocosDb = await DreModeloBloco.findAll({
            where: { dre_modelo_id: codigo },
            order: [['ordem', 'ASC']],
            include: [
                { model: DreModeloBlocoConta, as: 'contas_rel' },
                { model: DreModeloBlocoFormula, as: 'formula_rel', order: [['codigo', 'ASC']] },
                { model: DreVariavel, as: 'variavel' }
            ]
        });

        const blocosFormatados = blocosDb.map(b => {
            return formatarBlocoParaFront(b, b.contas_rel, b.formula_rel);
        });

        const resultado = modelo.toJSON();
        resultado.blocos = blocosFormatados;

        return res.json(resultado);
    } catch (error) {
        console.error("Erro ao buscar modelo de DRE:", error);
        return res.status(500).json({ error: "Erro ao buscar modelo de DRE", message: error.message });
    }
};

module.exports.create = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1005.02)');

    const { nome, descricao, ativo, blocos } = req.body || {};
    const problemas = [];
    if (!nome || !String(nome).trim()) problemas.push('Informe o nome do modelo');
    problemas.push(...await validarBlocos(blocos));
    if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

    const transaction = await dbFinanceiro.transaction();
    try {

        const novoModelo = await DreModelo.create({
            nome: String(nome).trim(),
            descricao: descricao ? String(descricao).trim() : null,
            ativo: (ativo === 'N') ? 'N' : 'S',
            data_cadastro: new Date()
        }, { transaction });

        if (Array.isArray(blocos) && blocos.length > 0) {
            for (let i = 0; i < blocos.length; i++) {
                const b = blocos[i];
                const ordem = parseInt(b.ordem, 10) || (i + 1);
                const nomeBloco = b.nome ? String(b.nome).trim() : `Bloco ${ordem}`;
                const tipo = b.tipo || 'contas';
                const sinal = (b.sinal === '-') ? '-' : '+';
                const destaque = (b.destaque === true || b.destaque === 'S') ? 'S' : 'N';
                const variavelId = (tipo === 'variavel' && b.variavel_id) ? parseInt(b.variavel_id, 10) : null;

                const contasArray = (tipo === 'contas' && Array.isArray(b.contas)) ? b.contas : [];
                const formulaArray = (tipo === 'formula' && Array.isArray(b.formula)) ? b.formula : [];

                const blocoCriado = await DreModeloBloco.create({
                    dre_modelo_id: novoModelo.codigo,
                    ordem: ordem,
                    nome: nomeBloco,
                    tipo: tipo,
                    sinal: sinal,
                    destaque: destaque,
                    variavel_id: variavelId,
                    contas: contasArray.length > 0 ? JSON.stringify(contasArray) : null,
                    formula: formulaArray.length > 0 ? JSON.stringify(formulaArray) : null
                }, { transaction });

                // Insere contas individualmente na tabela normalizada
                if (contasArray.length > 0) {
                    const contasToInsert = contasArray.map(cod => ({
                        bloco_id: blocoCriado.codigo,
                        cod_contabil: String(cod).trim()
                    }));
                    await DreModeloBlocoConta.bulkCreate(contasToInsert, { transaction });
                }

                // Insere formulas individualmente na tabela normalizada
                if (formulaArray.length > 0) {
                    const formulasToInsert = formulaArray.map(f => ({
                        bloco_id: blocoCriado.codigo,
                        bloco_ordem: parseInt(f.bloco_ordem, 10) || 1,
                        operador: (f.operador === '-') ? '-' : '+'
                    }));
                    await DreModeloBlocoFormula.bulkCreate(formulasToInsert, { transaction });
                }
            }
        }

        await transaction.commit();
        await auditoria.registrar(req, { ...LOG, registroId: novoModelo.codigo, acao: 'I', depois: await modeloParaLog(novoModelo.codigo), descricao: novoModelo.nome });

        // Recarrega o modelo completo para retorno
        const modeloCriado = await DreModelo.findOne({ where: { codigo: novoModelo.codigo } });
        const blocosDb = await DreModeloBloco.findAll({
            where: { dre_modelo_id: novoModelo.codigo },
            order: [['ordem', 'ASC']],
            include: [
                { model: DreModeloBlocoConta, as: 'contas_rel' },
                { model: DreModeloBlocoFormula, as: 'formula_rel', order: [['codigo', 'ASC']] },
                { model: DreVariavel, as: 'variavel' }
            ]
        });

        const resultado = modeloCriado.toJSON();
        resultado.blocos = blocosDb.map(b => formatarBlocoParaFront(b, b.contas_rel, b.formula_rel));

        return res.status(201).json(resultado);
    } catch (error) {
        await transaction.rollback();
        console.error("Erro ao criar modelo de DRE:", error);
        return res.status(500).json({ error: "Erro ao criar modelo de DRE", message: error.message });
    }
};

module.exports.update = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1005.03)');

    const { nome, descricao, ativo, blocos } = req.body || {};
    const problemas = [];
    if (typeof nome !== 'undefined' && !String(nome || '').trim()) problemas.push('Informe o nome do modelo');
    problemas.push(...await validarBlocos(blocos));
    if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

    const transaction = await dbFinanceiro.transaction();
    try {
        const codigo = helper.verificarDecodificarPk(req.params.id);
        const modelo = await DreModelo.findOne({ where: { codigo: codigo } });

        if (!modelo) {
            await transaction.rollback();
            return res.status(404).json({ message: `Modelo de DRE #${req.params.id} não encontrado.` });
        }

        const antes = await modeloParaLog(codigo);
        const dadosAtualizar = {};

        if (typeof nome !== 'undefined') {
            dadosAtualizar.nome = String(nome).trim();
        }

        if (typeof descricao !== 'undefined') {
            dadosAtualizar.descricao = descricao ? String(descricao).trim() : null;
        }

        if (typeof ativo !== 'undefined') {
            dadosAtualizar.ativo = (ativo === 'N') ? 'N' : 'S';
        }

        await modelo.update(dadosAtualizar, { transaction });

        // Se blocos foram enviados, substitui os blocos existentes
        if (typeof blocos !== 'undefined' && Array.isArray(blocos)) {
            // Remove os blocos existentes (as tabelas filhas são excluídas via CASCADE)
            await DreModeloBloco.destroy({
                where: { dre_modelo_id: codigo },
                transaction
            });

            for (let i = 0; i < blocos.length; i++) {
                const b = blocos[i];
                const ordem = parseInt(b.ordem, 10) || (i + 1);
                const nomeBloco = b.nome ? String(b.nome).trim() : `Bloco ${ordem}`;
                const tipo = b.tipo || 'contas';
                const sinal = (b.sinal === '-') ? '-' : '+';
                const destaque = (b.destaque === true || b.destaque === 'S') ? 'S' : 'N';
                const variavelId = (tipo === 'variavel' && b.variavel_id) ? parseInt(b.variavel_id, 10) : null;

                const contasArray = (tipo === 'contas' && Array.isArray(b.contas)) ? b.contas : [];
                const formulaArray = (tipo === 'formula' && Array.isArray(b.formula)) ? b.formula : [];

                const blocoCriado = await DreModeloBloco.create({
                    dre_modelo_id: codigo,
                    ordem: ordem,
                    nome: nomeBloco,
                    tipo: tipo,
                    sinal: sinal,
                    destaque: destaque,
                    variavel_id: variavelId,
                    contas: contasArray.length > 0 ? JSON.stringify(contasArray) : null,
                    formula: formulaArray.length > 0 ? JSON.stringify(formulaArray) : null
                }, { transaction });

                // Insere contas individualmente
                if (contasArray.length > 0) {
                    const contasToInsert = contasArray.map(cod => ({
                        bloco_id: blocoCriado.codigo,
                        cod_contabil: String(cod).trim()
                    }));
                    await DreModeloBlocoConta.bulkCreate(contasToInsert, { transaction });
                }

                // Insere formulas individualmente
                if (formulaArray.length > 0) {
                    const formulasToInsert = formulaArray.map(f => ({
                        bloco_id: blocoCriado.codigo,
                        bloco_ordem: parseInt(f.bloco_ordem, 10) || 1,
                        operador: (f.operador === '-') ? '-' : '+'
                    }));
                    await DreModeloBlocoFormula.bulkCreate(formulasToInsert, { transaction });
                }
            }
        }

        await transaction.commit();
        await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: await modeloParaLog(codigo), descricao: dadosAtualizar.nome || modelo.nome });

        // Recarrega os dados completos para retorno
        const modeloAtualizado = await DreModelo.findOne({ where: { codigo: codigo } });
        const blocosDb = await DreModeloBloco.findAll({
            where: { dre_modelo_id: codigo },
            order: [['ordem', 'ASC']],
            include: [
                { model: DreModeloBlocoConta, as: 'contas_rel' },
                { model: DreModeloBlocoFormula, as: 'formula_rel', order: [['codigo', 'ASC']] },
                { model: DreVariavel, as: 'variavel' }
            ]
        });

        const resultado = modeloAtualizado.toJSON();
        resultado.blocos = blocosDb.map(b => formatarBlocoParaFront(b, b.contas_rel, b.formula_rel));

        return res.json({
            message: `Modelo de DRE #${req.params.id} atualizado com sucesso.`,
            data: resultado
        });
    } catch (error) {
        await transaction.rollback();
        console.error("Erro ao atualizar modelo de DRE:", error);
        return res.status(500).json({ error: "Erro ao atualizar modelo de DRE", message: error.message });
    }
};

module.exports.delete = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1005.04)');

    try {
        const id = req.params.id;
        const list_ids = [];

        id.split(',').forEach(function (value) {
            list_ids.push(helper.verificarDecodificarPk(value));
        });

        const excluidos = [];
        for (const codigo of list_ids) {
            const antes = await modeloParaLog(codigo);
            if (antes) excluidos.push(antes);
        }

        // Graças ao ON DELETE CASCADE no banco, apagar o modelo remove blocos, contas e fórmulas
        const num = await DreModelo.destroy({ where: { codigo: { [Op.in]: list_ids } } });
        for (const antes of excluidos) {
            await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'E', antes, descricao: antes.nome });
        }

        if (num > 0) {
            return res.json({ message: `${num} modelo(s) de DRE removido(s) com sucesso.` });
        } else {
            return res.status(404).json({ message: `Modelo(s) de DRE #${id} não encontrado(s).` });
        }
    } catch (error) {
        console.error("Erro ao remover modelo de DRE:", error);
        return res.status(500).json({ error: "Erro ao remover modelo de DRE", message: error.message });
    }
};
