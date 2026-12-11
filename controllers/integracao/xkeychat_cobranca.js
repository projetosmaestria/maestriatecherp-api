const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const servico = require('../../services/integracao/xkeychat_cobranca');
const carta = require('../../services/financeiro/cobranca/carta');
const cron = require('../../services/integracao/xkeychat_cron');
const xk = require('./xkeychat')._interno;

/*
 * Financeiro > Cobrança automática pelo XKEYchat (regras de parametros_cobranca_automatica, como a tela de parâmetros
 * de cobrança automática do desktop). Consultar: 1032.01 ou 1032.06; gravar, ligar/desligar e executar agora: 1032.06.
 *
 *   GET    /xkeychat/cobranca_automatica/:empresa               configuração, regras, modelos de carta e tipos de recebimento
 *   PUT    /xkeychat/cobranca_automatica/:empresa               { ligada, hora_inicio, hora_fim } — ligar na web desliga o envio do desktop
 *   POST   /xkeychat/cobranca_automatica/:empresa/regras        regra nova
 *   PUT    /xkeychat/cobranca_automatica/:empresa/regras/:id    altera a regra
 *   DELETE /xkeychat/cobranca_automatica/:empresa/regras/:id    exclui a regra
 *   POST   /xkeychat/cobranca_automatica/:empresa/executar      executa agora (fora do horário e mesmo que já tenha rodado hoje)
 */

const P = () => bancoEmpresa.prefixo();
const n = (v) => Number(v) || 0;
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const LOG_REGRA = {
    tabela: 'parametros_cobranca_automatica', entidade: 'Regra de cobrança automática',
    rotulos: {
        carta: 'Modelo de carta', dias: 'Dias', condicao: 'Quando', parametro: 'Contar a partir de', ativo: 'Ativa', anexar_boleto: 'Anexar boleto', todos_tipos: 'Tipos de recebimento',
        tipos: 'Tipos escolhidos', agrupa: 'Agrupar títulos do cliente', dias_uteis: 'Só em dias úteis', retroativo: 'Enviar os de dias não úteis', atendente_nome: 'Atendente',
        equipe_nome: 'Equipe', robo_nome: 'Robô (chatbot)', finalizar_atendimento: 'Finalizar o atendimento após o envio',
    },
};
const paraLog = (r) => (r ? {
    carta: `${r.carta} - ${r.carta_descricao || ''}`, dias: r.dias, condicao: r.condicao, parametro: r.parametro, ativo: r.ativo, anexar_boleto: r.anexar_boleto, todos_tipos: r.todos_tipos,
    tipos: (r.tipos || []).join(', '), agrupa: r.agrupa, dias_uteis: r.dias_uteis, retroativo: r.retroativo, atendente_nome: r.atendente_nome, equipe_nome: r.equipe_nome, robo_nome: r.robo_nome,
    finalizar_atendimento: r.finalizar_atendimento,
} : null);

async function podeConsultar(req) { return (await xk.pode(req, 'cobranca')) || (await xk.pode(req, 'consultar')); }

async function inicio(req, res) {
    if (!await podeConsultar(req)) { xk.semPermissao(res, 'consultar a cobrança automática pelo MaestriaTech Chat', 'cobranca'); return false; }
    if (!await xk.empresaLiberada(req, req.params.empresa)) { res.status(404).json({ message: NAO_LIBERADA }); return false; }
    return true;
}
async function inicioGravar(req, res) {
    if (!await xk.pode(req, 'cobranca')) { xk.semPermissao(res, 'alterar a cobrança automática pelo MaestriaTech Chat', 'cobranca'); return false; }
    if (!await xk.empresaLiberada(req, req.params.empresa)) { res.status(404).json({ message: NAO_LIBERADA }); return false; }
    return true;
}
function erroInterno(res, onde, erro) {
    console.error(`Erro em xkeychat_cobranca.${onde}:`, erro);
    if (!res.headersSent) res.status(500).json({ message: 'Erro na cobrança automática pelo MaestriaTech Chat.' });
}

module.exports.obter = async function (req, res) {
    try {
        if (!await inicio(req, res)) return;
        const empresa = n(req.params.empresa);
        const [conf, regras, modelos, tipos] = await Promise.all([
            servico.configuracao(empresa), servico.regras(empresa), carta.modelos(empresa, { inativos: true }),
            db_principal.query(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${P()}_financeiro.tip_rece WHERE IFNULL(ATIVO, 'S') <> 'N' AND (FILIAL = :e OR IFNULL(FILIAL, 0) = 0) ORDER BY NOME`,
                { type: QueryTypes.SELECT, replacements: { e: empresa } }).catch(() => []),
        ]);
        res.json({ ...conf, rotina_agendada: cron.ligado(), regras, modelos: modelos.filter((m) => m.whatsapp || m.formato === 'EMAIL_HTML'), tipos_recebimento: tipos });
    } catch (erro) { erroInterno(res, 'obter', erro); }
};

module.exports.configurar = async function (req, res) {
    try {
        if (!await inicioGravar(req, res)) return;
        const empresa = n(req.params.empresa);
        const b = req.body || {};
        const antes = await servico.configuracao(empresa);
        const ligada = b.ligada === 'S' || b.ligada === true;
        if (b.hora_inicio && b.hora_fim && String(b.hora_inicio) >= String(b.hora_fim)) return res.status(422).json({ message: 'O horário de início precisa ser antes do fim.' });
        await servico.gravarConfiguracao(empresa, { ligada, hora_inicio: b.hora_inicio || antes.hora_inicio, hora_fim: b.hora_fim || antes.hora_fim }, req.userId);
        const depois = await servico.configuracao(empresa);
        await auditoria.registrar(req, {
            // Mesmo registro da configuração (integracao_helena, por empresa): aparece no histórico da tela do XKEYchat
            tabela: 'integracao_helena', entidade: 'Cobrança automática (MaestriaTech Chat)', registroId: empresa, acao: 'A',
            rotulos: { ligada: 'Cobrança automática pelo MaestriaTech', hora_inicio: 'Início', hora_fim: 'Fim' },
            antes: { ligada: antes.ligada ? 'S' : 'N', hora_inicio: antes.hora_inicio, hora_fim: antes.hora_fim },
            depois: { ligada: depois.ligada ? 'S' : 'N', hora_inicio: depois.hora_inicio, hora_fim: depois.hora_fim }, descricao: `empresa ${empresa}`,
        });
        if (antes.ligada !== depois.ligada) {
            await auditoria.logDesktop(req, '5', `COBRANCA AUTOMATICA DA EMPRESA ${empresa} ${depois.ligada ? 'PASSOU PARA O MaestriaTech (MaestriaTech Chat): REGRAS DE WHATSAPP INATIVAS NO DESKTOP' : 'VOLTOU PARA O MaestriaTech desktop'}`);
        }
        res.json({ message: depois.ligada ? 'Cobrança automática ligada no MaestriaTech. As regras de WhatsApp desta empresa deixam de ser enviadas pelo MaestriaTech desktop.' : 'Cobrança automática desligada no MaestriaTech. As regras voltaram para o MaestriaTech desktop como estavam.', ...depois, regras: await servico.regras(empresa) });
    } catch (erro) { erroInterno(res, 'configurar', erro); }
};

async function gravarRegra(req, res, id) {
    try {
        if (!await inicioGravar(req, res)) return;
        const empresa = n(req.params.empresa);
        const antes = id ? (await servico.regras(empresa)).find((r) => r.id === n(id)) : null;
        if (id && !antes) return res.status(404).json({ message: 'Regra não encontrada.' });
        const r = await servico.gravarRegra(empresa, req.body || {}, id);
        if (r.naoEncontrada) return res.status(404).json({ message: 'Regra não encontrada.' });
        if (r.erros) return res.status(422).json({ message: r.erros.join('<br>'), erros: r.erros });
        const depois = (await servico.regras(empresa)).find((x) => x.id === r.id);
        await auditoria.registrar(req, { ...LOG_REGRA, registroId: r.id, acao: id ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: depois ? depois.descricao : '' });
        res.status(id ? 200 : 201).json({ message: 'Regra gravada.', regra: depois });
    } catch (erro) { erroInterno(res, 'gravarRegra', erro); }
}
module.exports.incluirRegra = (req, res) => gravarRegra(req, res, null);
module.exports.alterarRegra = (req, res) => gravarRegra(req, res, n(req.params.id));

module.exports.excluirRegra = async function (req, res) {
    try {
        if (!await inicioGravar(req, res)) return;
        const empresa = n(req.params.empresa);
        const antes = (await servico.regras(empresa)).find((r) => r.id === n(req.params.id));
        if (!antes || !(await servico.excluirRegra(empresa, req.params.id))) return res.status(404).json({ message: 'Regra não encontrada.' });
        await auditoria.registrar(req, { ...LOG_REGRA, registroId: antes.id, acao: 'E', antes: paraLog(antes), descricao: antes.descricao });
        res.json({ message: 'Regra excluída.' });
    } catch (erro) { erroInterno(res, 'excluirRegra', erro); }
};

module.exports.executar = async function (req, res) {
    try {
        if (!await inicioGravar(req, res)) return;
        const r = await servico.executarEmpresa(n(req.params.empresa), { manual: true, usuarioId: req.userId });
        if (r.ocupado) return res.status(409).json({ message: 'A cobrança automática desta empresa já está sendo executada. Tente de novo em instantes.' });
        if (r.ignorado) return res.status(409).json({ message: `Nada foi executado: ${r.ignorado}.` });
        await auditoria.logDesktop(req, '5', `COBRANCA AUTOMATICA (MaestriaTech Chat) EXECUTADA PELO MaestriaTech NA EMPRESA ${n(req.params.empresa)}: ${r.mensagem}`.slice(0, 1000));
        res.json({ message: r.mensagem, ...r });
    } catch (erro) { erroInterno(res, 'executar', erro); }
};
