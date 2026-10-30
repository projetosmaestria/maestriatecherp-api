const { QueryTypes, Op } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const DreVariavel = require('../../models/financeiro/dre_variavel');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');

// Permissões de Parâmetros > Colaboradores > Configurar Permissões > Financeiro > Movimentação
//   1006 - Variáveis de DRE (gravação; a consulta não é barrada: o editor de modelos lista as variáveis)
//   149 - Análise financeira > 149.01 Acessar (DRE): cálculo do CMV usado pelo relatório DRE Gerencial
const PERMISSAO_NOVO = '1006.02';
const PERMISSAO_ALTERAR = '1006.03';
const PERMISSAO_EXCLUIR = '1006.04';
const PERMISSAO_DRE = '149.01';
const CAMINHO_ACESSO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação';

function semPermissao(res, acao, item, funcao) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_ACESSO} &gt; ${item} &gt; Marcar ${funcao}</small>`
    });
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
    tabela: 'dre_variavel',
    entidade: 'Variável de DRE',
    rotulos: { nome: 'Nome da variável', identificador: 'Identificador nas fórmulas', descricao: 'Descrição / Finalidade', ativo: 'Cadastro ativo' },
};
const paraLog = (v) => (v ? { ...(typeof v.get === 'function' ? v.get({ plain: true }) : v) } : v);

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
                // Mantém ordenação padrão em caso de erro no parse do JSON
            }
        }

        let where = [];
        where = helper.tratarBuscaTextoOuCodigo(req.query.texto, ['codigo', 'nome', 'identificador'], where);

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
        let variaveis = null;

        if (limit === -1) {
            variaveis = await DreVariavel.findAll({ where: where, order: order_obj });
        } else {
            variaveis = await DreVariavel.findAll({ where: where, offset: offset, limit: limit, order: order_obj });
        }

        const total = await DreVariavel.count({ where: where });
        return res.json({ total: total, data: variaveis });

    } catch (error) {
        console.error("Erro ao listar variáveis do DRE:", error);
        return res.status(500).json({ error: "Erro ao listar variáveis do DRE", message: error.message });
    }
};

module.exports.read = async function (req, res) {
    try {
        const codigo = helper.verificarDecodificarPk(req.params.id);
        const variavel = await DreVariavel.findOne({ where: { codigo: codigo } });

        if (!variavel) {
            return res.status(404).json({ message: `Variável do DRE #${req.params.id} não encontrada.` });
        }

        return res.json(variavel);
    } catch (error) {
        console.error("Erro ao buscar variável do DRE:", error);
        return res.status(500).json({ error: "Erro ao buscar variável do DRE", message: error.message });
    }
};

module.exports.create = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar variáveis de DRE', '1006 - Variáveis de DRE', 'Novo (1006.02)');

    try {
        const { nome, identificador, descricao, ativo } = req.body || {};

        if (!nome || !String(nome).trim()) {
            return res.status(422).json({ message: "O nome da variável é obrigatório." });
        }

        if (!identificador || !String(identificador).trim()) {
            return res.status(422).json({ message: "O identificador da variável é obrigatório." });
        }

        const identificadorLimpo = String(identificador).trim().toLowerCase();

        // Verifica duplicidade do identificador
        const existente = await DreVariavel.findOne({
            where: { identificador: identificadorLimpo }
        });

        if (existente) {
            return res.status(422).json({ message: `O identificador '${identificadorLimpo}' já está em uso por outra variável.` });
        }

        const novaVariavel = await DreVariavel.create({
            nome: String(nome).trim(),
            identificador: identificadorLimpo,
            descricao: descricao ? String(descricao).trim() : null,
            ativo: (ativo === 'N') ? 'N' : 'S',
            data_cadastro: new Date()
        });

        await auditoria.registrar(req, { ...LOG, registroId: novaVariavel.codigo, acao: 'I', depois: paraLog(novaVariavel), descricao: novaVariavel.nome });
        return res.status(201).json(novaVariavel);
    } catch (error) {
        console.error("Erro ao criar variável do DRE:", error);
        return res.status(500).json({ error: "Erro ao criar variável do DRE", message: error.message });
    }
};

module.exports.update = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar variáveis de DRE', '1006 - Variáveis de DRE', 'Alterar (1006.03)');

    try {
        const codigo = helper.verificarDecodificarPk(req.params.id);
        const variavel = await DreVariavel.findOne({ where: { codigo: codigo } });

        if (!variavel) {
            return res.status(404).json({ message: `Variável do DRE #${req.params.id} não encontrada.` });
        }

        const antes = paraLog(variavel);
        const { nome, identificador, descricao, ativo } = req.body || {};
        const dadosAtualizar = {};

        if (typeof nome !== 'undefined') {
            dadosAtualizar.nome = String(nome).trim();
        }

        if (typeof identificador !== 'undefined') {
            const identificadorLimpo = String(identificador).trim().toLowerCase();
            // Verifica se o identificador não está sendo usado por outro registro
            const existente = await DreVariavel.findOne({
                where: {
                    identificador: identificadorLimpo,
                    codigo: { [Op.ne]: codigo }
                }
            });

            if (existente) {
                return res.status(422).json({ message: `O identificador '${identificadorLimpo}' já está em uso por outra variável.` });
            }
            dadosAtualizar.identificador = identificadorLimpo;
        }

        if (typeof descricao !== 'undefined') {
            dadosAtualizar.descricao = descricao ? String(descricao).trim() : null;
        }

        if (typeof ativo !== 'undefined') {
            dadosAtualizar.ativo = (ativo === 'N') ? 'N' : 'S';
        }

        if (dadosAtualizar.nome === '') {
            return res.status(422).json({ message: "O nome da variável é obrigatório." });
        }
        if (dadosAtualizar.identificador === '') {
            return res.status(422).json({ message: "O identificador da variável é obrigatório." });
        }

        await variavel.update(dadosAtualizar);
        await auditoria.registrar(req, { ...LOG, registroId: variavel.codigo, acao: 'A', antes, depois: paraLog(variavel), descricao: variavel.nome });

        return res.json({
            message: `Variável do DRE #${req.params.id} atualizada com sucesso.`,
            data: variavel
        });
    } catch (error) {
        console.error("Erro ao atualizar variável do DRE:", error);
        return res.status(500).json({ error: "Erro ao atualizar variável do DRE", message: error.message });
    }
};

module.exports.delete = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir variáveis de DRE', '1006 - Variáveis de DRE', 'Excluir (1006.04)');

    try {
        const id = req.params.id;
        const list_ids = [];

        id.split(',').forEach(function (value) {
            list_ids.push(helper.verificarDecodificarPk(value));
        });

        // Variável usada em blocos de modelos de DRE não é excluída: o caminho é inativar
        const emUso = await dbPrincipal.query(
            `SELECT B.VARIAVEL_ID AS variavel, V.NOME AS nome, COUNT(DISTINCT B.DRE_MODELO_ID) AS modelos
               FROM \`${bancoEmpresa.prefixo()}_financeiro\`.dre_modelo_bloco B
               JOIN \`${bancoEmpresa.prefixo()}_financeiro\`.dre_variavel V ON V.CODIGO = B.VARIAVEL_ID
              WHERE B.VARIAVEL_ID IN (:ids) GROUP BY B.VARIAVEL_ID, V.NOME`,
            { replacements: { ids: list_ids }, type: QueryTypes.SELECT }
        );
        if (emUso.length) {
            // Tudo ou nada: com alguma variável em uso, nenhuma das selecionadas é excluída
            return res.status(409).json({ message: `Nenhuma variável foi excluída: há variáveis em uso, que devem ser inativadas. ${emUso.map((u) => `${u.variavel} - ${u.nome}: ${u.modelos} modelo(s) de DRE`).join('; ')}` });
        }

        const excluidas = await DreVariavel.findAll({ where: { codigo: { [Op.in]: list_ids } } });
        const num = await DreVariavel.destroy({ where: { codigo: { [Op.in]: list_ids } } });
        for (const antes of excluidas) {
            await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'E', antes: paraLog(antes), descricao: antes.nome });
        }

        if (num > 0) {
            return res.json({ message: `${num} variável(is) do DRE removida(s) com sucesso.` });
        } else {
            return res.status(404).json({ message: `Variável(is) do DRE #${id} não encontrada(s).` });
        }
    } catch (error) {
        console.error("Erro ao remover variável do DRE:", error);
        return res.status(500).json({ error: "Erro ao remover variável do DRE", message: error.message });
    }
};

/**
 * Calcula o Custo Médio de Venda (CMV) para as notas fiscais do período selecionado
 * Filtra faturamentos com transação vinculada a plano_financeiro com TOTAL_RESULT = 'S',
 * busca os produtos em mvto_produtos com CHAVE_MVTO = cad_nf.CODIGO
 * e calcula a soma de QUANTIDADE * CUSTO_MEDIO.
 */
module.exports.calcularCmv = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_DRE, req.userId)) return semPermissao(res, 'acessar o DRE Gerencial', '149 - Análise financeira', 'Acessar (149.01)');

    try {
        const { filial, centro_custo, mes, ano } = req.query;

        console.log('[DRE CMV] -> Iniciando cálculo do CMV');
        console.log('[DRE CMV] Parâmetros recebidos:', { filial, centro_custo, mes, ano });

        if (!mes || !ano) {
            console.warn('[DRE CMV] Parâmetros mês e ano não fornecidos.');
            return res.status(400).json({
                success: false,
                message: "Parâmetros mês e ano são obrigatórios."
            });
        }

        const mesInt = parseInt(mes, 10);
        const anoInt = parseInt(ano, 10);
        if (isNaN(mesInt) || isNaN(anoInt) || mesInt < 1 || mesInt > 12) {
            console.warn('[DRE CMV] Mês ou ano inválido:', { mes, ano });
            return res.status(400).json({
                success: false,
                message: "Mês ou ano inválido."
            });
        }

        const mesStr = String(mesInt).padStart(2, '0');
        const ultimoDiaNum = new Date(anoInt, mesInt, 0).getDate();
        const dataInicial = `${anoInt}-${mesStr}-01 00:00:00`;
        const dataFinal = `${anoInt}-${mesStr}-${String(ultimoDiaNum).padStart(2, '0')} 23:59:59`;
        console.log('[DRE CMV] Intervalo de datas calculado:', { dataInicial, dataFinal });

        // Obtém filiais permitidas caso o usuário não seja supervisor e não tenha selecionado filial
        let idsFiliais = [];
        if (!filial && req.supervisor === 'N') {
            const UsuarioFilial = require("../../models/vendas/usuario_filial");
            const filiaisPermitidas = await UsuarioFilial.findAll({
                where: { id_usuario: req.userId },
                attributes: ['id_filial']
            });
            idsFiliais = filiaisPermitidas.map(f => f.id_filial);
            if (idsFiliais.length === 0) {
                idsFiliais = [-1];
            }
            console.log('[DRE CMV] Filiais permitidas para o usuário:', idsFiliais);
        }

        let sqlWhere = `
            WHERE t.TIPO = 'V'
              AND pf.TOTAL_RESULT = 'S'
              AND nf.CANCELADA = 'N'
              AND (mp.CANCELADA = 'N' OR mp.CANCELADA IS NULL)
              AND nf.DATA_EMISSAO >= :dataInicial
              AND nf.DATA_EMISSAO <= :dataFinal
        `;
        const replacements = { dataInicial, dataFinal };

        if (filial && String(filial).trim() !== '') {
            sqlWhere += ` AND nf.FILIAL = :filial`;
            replacements.filial = filial;
        } else if (idsFiliais.length > 0) {
            sqlWhere += ` AND nf.FILIAL IN (:filiaisPermitidas)`;
            replacements.filiaisPermitidas = idsFiliais;
        }

        let centroCustoIds = [];
        if (centro_custo) {
            if (Array.isArray(centro_custo)) {
                centroCustoIds = centro_custo.map(c => parseInt(c, 10)).filter(c => !isNaN(c));
            } else if (typeof centro_custo === 'string' && centro_custo.trim() !== '') {
                centroCustoIds = centro_custo.split(',').map(c => parseInt(c.trim(), 10)).filter(c => !isNaN(c));
            }
        }

        if (centroCustoIds.length > 0) {
            sqlWhere += ` AND nf.CENTRO_CUSTO IN (:centrosCusto)`;
            replacements.centrosCusto = centroCustoIds;
        }

        console.log('[DRE CMV] Replacements da query:', replacements);

        const query = `
            SELECT 
                COUNT(DISTINCT nf.CODIGO) AS total_notas,
                COUNT(mp.CODIGO) AS total_itens,
                COALESCE(SUM(mp.QUANTIDADE * mp.CUSTO_MEDIO), 0) AS total_cmv
            FROM cad_nf nf
            INNER JOIN transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
            INNER JOIN plano_financeiro pf ON pf.CODIGO = t.CENTRO_CUSTO
            INNER JOIN mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO
            ${sqlWhere}
        `;

        const resultado = await dbPrincipal.query(query, {
            replacements,
            type: QueryTypes.SELECT
        });

        const totalCmv = (resultado && resultado[0] && resultado[0].total_cmv)
            ? parseFloat(resultado[0].total_cmv)
            : 0;
        const totalNotas = (resultado && resultado[0] && resultado[0].total_notas)
            ? parseInt(resultado[0].total_notas, 10)
            : 0;
        const totalItens = (resultado && resultado[0] && resultado[0].total_itens)
            ? parseInt(resultado[0].total_itens, 10)
            : 0;

        console.log('[DRE CMV] Resultado da consulta:', { totalCmv, totalNotas, totalItens });

        return res.json({
            success: true,
            identificador: 'cmv',
            valor: totalCmv,
            total_notas: totalNotas,
            total_itens: totalItens,
            periodo: {
                mes: mesInt,
                ano: anoInt,
                data_inicial: dataInicial,
                data_final: dataFinal
            }
        });
    } catch (error) {
        console.error("[DRE CMV] Erro ao calcular CMV:", error);
        return res.status(500).json({ error: "Erro ao calcular CMV", message: error.message });
    }
};

