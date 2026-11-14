const { QueryTypes } = require('sequelize');
const financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const receber = require('./contas_receber');
const http = require('../../services/financeiro/projuris/cliente_http');
const fila = require('../../services/financeiro/projuris/fila');
const c = require('../../services/financeiro/projuris/conversao');

/*
 * "Vínculo ProJuris" no Mais ações do contas a receber (no desktop: aba ProJuris do título, uFrmContaReceberProJuris,
 * permissão 102.38 - Alterar Projuris).
 *
 *   GET    /contas_receber/:id/projuris   vínculo (títulos/parcela do ProJuris, data da baixa enviada, pendência na fila, parcela no ProJuris)  102.01
 *   PUT    /contas_receber/:id/projuris   { projuris_id, parcela_projuris_id }  liga ou corrige o vínculo                                    102.38
 *   DELETE /contas_receber/:id/projuris   desliga (o título deixa de ser enviado ao ProJuris)                                                102.38
 *
 * Segue as empresas liberadas e a visibilidade do contas a receber (tituloDaRota). Gravações com auditoria.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const consultar = (sql, replacements) => financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Alterar Projuris (102.38)';
const ROTULOS = { projuris_id: 'Título no ProJuris', parcela_projuris_id: 'Parcela no ProJuris', data_baixa: 'Baixa enviada em' };

async function podeAlterar(req) {
    return req.supervisor === 'S' || req.restrito || helper.verificarPermissao('102.38', req.userId);
}
function semPermissao(res) {
    return res.status(403).json({ message: `Você não tem permissão para alterar o vínculo do título com o ProJuris.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`, permissao: '102.38' });
}

async function vinculo(codigo) {
    const [l] = await consultar(`SELECT ID id, PROJURIS_ID projuris_id, PARCELA_PROJURIS_ID parcela_projuris_id, DATE_FORMAT(DATA_BAIXA, '%Y-%m-%d') data_baixa, JSON json
		FROM ${FIN()}.ct_receb_projuris WHERE CONTA_RECEBER_ID = :codigo ORDER BY ID LIMIT 1`, { codigo });
    return l || null;
}

function resumoParcela(json, parcelaId) {
    const j = c.lerJson(json);
    if (!j) return null;
    const p = c.parcela(j, parcelaId);
    return {
        identificador: j.identificador || '', documento: c.documento(j), cliente: j.fonecedorPessoa ? j.fonecedorPessoa.valor : '',
        parcela: p ? { numero: p.numeroParcela, valor: c.r2(c.numero(p.valorPagamento)), vencimento: c.msParaData(p.dataVencimento), baixado: !!p.baixado, tipo: p.pagamentoTipo || '', conta: p.conta ? p.conta.valor : '' } : null,
        parcelas: c.parcelas(j).length,
    };
}

module.exports.obter = async function (req, res) {
    try {
        const t = await receber.tituloDaRota(req, res);
        if (!t) return;
        const v = await vinculo(t.codigo);
        const [pend] = await consultar(`SELECT ID id, RESULTADO resultado, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i') data FROM ${PRI()}.pendencias_integracao
			WHERE API = 'PROJURIS' AND OBJETO = 'CONTA_RECEBER' AND ID_OBJETO = :codigo ORDER BY ID LIMIT 1`, { codigo: t.codigo }).catch(() => [null]);
        const ligadas = await fila.empresasLigadas();
        res.json({
            titulo: helper.verificarCodificarPk(t.codigo), integracao_ligada: ligadas.has(Number(t.filial)), pode_alterar: !!(await podeAlterar(req)),
            vinculado: !!v, projuris_id: v ? Number(v.projuris_id) || null : null, parcela_projuris_id: v ? Number(v.parcela_projuris_id) || null : null,
            data_baixa: v && v.data_baixa && v.data_baixa > '1900-01-01' ? v.data_baixa : null,
            projuris: v ? resumoParcela(v.json, v.parcela_projuris_id) : null,
            pendencia: pend ? { id: pend.id, data: pend.data, situacao: String(pend.resultado || '').trim() ? 'erro' : 'aguardando', resultado: String(pend.resultado || '').trim() } : null,
        });
    } catch (erro) {
        console.error('Erro em contas_receber_projuris.obter:', erro);
        res.status(500).json({ message: 'Erro ao consultar o vínculo com o ProJuris.' });
    }
};

module.exports.salvar = async function (req, res) {
    try {
        const t = await receber.tituloDaRota(req, res);
        if (!t) return;
        if (!(await podeAlterar(req))) return semPermissao(res);
        const b = req.body || {};
        const projurisId = String(b.projuris_id ?? '').trim();
        const parcelaId = String(b.parcela_projuris_id ?? '').trim();
        const problemas = [];
        if (!/^\d{1,10}$/.test(projurisId) || Number(projurisId) <= 0) problemas.push('Informe o código do título no ProJuris (só números)');
        if (!/^\d{1,10}$/.test(parcelaId) || Number(parcelaId) <= 0) problemas.push('Informe o código da parcela no ProJuris (só números)');
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
        const [outro] = await consultar(`SELECT CONTA_RECEBER_ID titulo FROM ${FIN()}.ct_receb_projuris WHERE PROJURIS_ID = :p AND PARCELA_PROJURIS_ID = :q AND CONTA_RECEBER_ID <> :codigo LIMIT 1`,
            { p: Number(projurisId), q: Number(parcelaId), codigo: t.codigo });
        if (outro) return res.status(409).json({ message: `Essa parcela do ProJuris já está ligada ao título ${outro.titulo}. Desligue-a de lá antes.`, titulo: outro.titulo });

        // Confere no ProJuris quando a integração da empresa estiver ligada (a parcela tem de existir no título informado)
        let json = null;
        const conf = await http.configuracao(t.filial);
        if (conf && conf.ativo && http.chamadaPermitida(http.urlApi())) {
            try {
                json = await http.chamar(conf, `/adv-service/receita-despesa/${Number(projurisId)}`);
            } catch (erro) {
                if (erro.status === 404) return res.status(422).json({ message: `O título ${projurisId} não existe no ProJuris.`, campos: ['Título no ProJuris'] });
                return res.status(502).json({ message: `Não foi possível conferir no ProJuris: ${erro.message}. Tente de novo.` });
            }
            if (!c.parcela(json, parcelaId)) return res.status(422).json({ message: `A parcela ${parcelaId} não pertence ao título ${projurisId} no ProJuris.`, campos: ['Parcela no ProJuris'] });
        }
        const antes = await vinculo(t.codigo);
        if (antes) {
            await financeiro.query(`UPDATE ${FIN()}.ct_receb_projuris SET PROJURIS_ID = :p, PARCELA_PROJURIS_ID = :q ${json ? ', JSON = :json' : ''}
				${Number(antes.projuris_id) !== Number(projurisId) || Number(antes.parcela_projuris_id) !== Number(parcelaId) ? ', DATA_BAIXA = NULL' : ''} WHERE ID = :id`,
            { type: QueryTypes.UPDATE, replacements: { p: Number(projurisId), q: Number(parcelaId), json: json ? JSON.stringify(json) : null, id: antes.id } });
        } else {
            await financeiro.query(`INSERT INTO ${FIN()}.ct_receb_projuris (CONTA_RECEBER_ID, PROJURIS_ID, PARCELA_PROJURIS_ID, JSON) VALUES (:codigo, :p, :q, :json)`,
                { type: QueryTypes.INSERT, replacements: { codigo: t.codigo, p: Number(projurisId), q: Number(parcelaId), json: json ? JSON.stringify(json) : null } });
        }
        const depois = await vinculo(t.codigo);
        await auditoria.registrar(req, {
            tabela: 'ct_receb_projuris', entidade: 'Vínculo ProJuris do título', registroId: t.codigo, acao: antes ? 'A' : 'I', descricao: `título ${t.codigo}`,
            antes: antes ? { projuris_id: antes.projuris_id, parcela_projuris_id: antes.parcela_projuris_id, data_baixa: antes.data_baixa } : null,
            depois: { projuris_id: depois.projuris_id, parcela_projuris_id: depois.parcela_projuris_id, data_baixa: depois.data_baixa }, rotulos: ROTULOS,
        });
        // Título já baixado e ligado agora: a baixa vai para a fila do ProJuris
        if (receber.baixado(t) && !(depois.data_baixa > '1900-01-01')) {
            await financeiro.transaction((tx) => fila.marcar(tx, { codigos: [t.codigo], evento: 'baixa' }));
        }
        res.json({ message: 'Vínculo com o ProJuris salvo.' });
    } catch (erro) {
        console.error('Erro em contas_receber_projuris.salvar:', erro);
        res.status(500).json({ message: 'Erro ao salvar o vínculo com o ProJuris.' });
    }
};

module.exports.excluir = async function (req, res) {
    try {
        const t = await receber.tituloDaRota(req, res);
        if (!t) return;
        if (!(await podeAlterar(req))) return semPermissao(res);
        const antes = await vinculo(t.codigo);
        if (!antes) return res.status(404).json({ message: 'O título não está ligado ao ProJuris.' });
        await financeiro.query(`DELETE FROM ${FIN()}.ct_receb_projuris WHERE ID = :id`, { type: QueryTypes.DELETE, replacements: { id: antes.id } });
        await financeiro.query(`DELETE FROM ${PRI()}.pendencias_integracao WHERE API = 'PROJURIS' AND OBJETO = 'CONTA_RECEBER' AND ID_OBJETO = :codigo`,
            { type: QueryTypes.DELETE, replacements: { codigo: t.codigo } });
        await auditoria.registrar(req, {
            tabela: 'ct_receb_projuris', entidade: 'Vínculo ProJuris do título', registroId: t.codigo, acao: 'E', descricao: `título ${t.codigo}`,
            antes: { projuris_id: antes.projuris_id, parcela_projuris_id: antes.parcela_projuris_id, data_baixa: antes.data_baixa }, rotulos: ROTULOS,
        });
        res.json({ message: 'Vínculo com o ProJuris removido. O título não será mais enviado ao ProJuris.' });
    } catch (erro) {
        console.error('Erro em contas_receber_projuris.excluir:', erro);
        res.status(500).json({ message: 'Erro ao remover o vínculo com o ProJuris.' });
    }
};
