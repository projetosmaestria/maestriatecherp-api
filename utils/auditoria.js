const LogAlteracao = require('../models/geral/log_alteracao');
const LogSistema = require('../models/geral/log_sistema');
const Colaborador = require('../models/vendas/colaborador');
const helper = require('./helper.util');

/*
 * Auditoria das ações do usuário nos cadastros (banco xlog).
 *
 * Grava em log_alteracao (detalhado: quem, quando, IP, tabela, registro, ação e campo a campo
 * antes → depois) e um resumo na tabela `log` do SAX desktop. Uma falha ao gravar o log nunca
 * interrompe a operação principal: o erro só vai para o console.
 *
 *   await auditoria.registrar(req, {
 *       tabela: 'cad_forn', entidade: 'Fornecedor', registroId: 123, acao: 'A',
 *       antes: registroAntes, depois: registroDepois,
 *       rotulos: { email: 'E-mail' }, ignorar: ['data_alteracao'],
 *   })
 */

const NOMES_ACAO = { I: 'incluído', A: 'alterado', E: 'excluído' };
const IGNORAR_SEMPRE = ['codigo', 'data_cadastro', 'data_alteracao', 'sincronizado'];

function agora() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return {
        data: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
        hora: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`,
    };
}

function ipDaRequisicao(req) {
    const encaminhado = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return (encaminhado || req.ip || (req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '').slice(0, 45);
}

// Valor comparável e legível: listas e objetos viram texto; vazio, nulo e 0 de "sem vínculo" ficam iguais a ''
function normalizar(valor) {
    if (valor === null || valor === undefined) return '';
    if (valor instanceof Date) return valor.toISOString().slice(0, 10);
    if (Array.isArray(valor)) {
        // Listas vinculadas (ex.: prazos por UF): cada item vira "valor / valor", sem os códigos internos
        return valor.map((item) => (item && typeof item === 'object'
            ? Object.entries(simples(item)).filter(([k]) => !['id', 'codigo', 'fornecedor_id', 'id_fornecedor'].includes(k)).map(([, v]) => normalizar(v)).join(' / ')
            : String(item))).join('; ');
    }
    if (typeof valor === 'object') return JSON.stringify(valor);
    const texto = String(valor).trim();
    // Valores de preenchimento do desktop ("(  )    -", "000-0", "00000-000") equivalem a vazio
    return /[1-9a-z]/i.test(texto) || texto === '0' ? texto : '';
}

// Valores de marcação viram Sim/Não no log (S/N e "True"/"False" do SAX)
function legivel(valor) {
    return { S: 'Sim', N: 'Não', True: 'Sim', False: 'Não' }[valor] ?? valor;
}

// Na inclusão e na exclusão, campos vazios ou desmarcados não informam nada
function semConteudo(valor) {
    return ['', '0', 'N', 'False'].includes(valor);
}

function rotuloPadrao(campo) {
    const texto = campo.replace(/_id$/, '').replace(/_/g, ' ');
    return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function simples(objeto) {
    if (!objeto) return {};
    return typeof objeto.get === 'function' ? objeto.get({ plain: true }) : objeto;
}

/** Lista campo a campo do que mudou entre dois registros (inclusão: antes vazio; exclusão: depois vazio). */
function diferencas(antes, depois, { rotulos = {}, ignorar = [] } = {}) {
    const a = simples(antes);
    const d = simples(depois);
    const campos = new Set([...Object.keys(a), ...Object.keys(d)]);
    const lista = [];

    for (const campo of campos) {
        if (IGNORAR_SEMPRE.includes(campo) || ignorar.includes(campo)) continue;
        const de = normalizar(a[campo]);
        const para = normalizar(d[campo]);
        if (de === para || ((de === '' || de === '0') && (para === '' || para === '0'))) continue;
        if (!antes && semConteudo(para)) continue;
        if (!depois && semConteudo(de)) continue;
        lista.push({ campo, rotulo: rotulos[campo] || rotuloPadrao(campo), de: legivel(de), para: legivel(para) });
    }
    return lista;
}

async function apelidoDoUsuario(req) {
    if (req._apelidoAuditoria !== undefined) return req._apelidoAuditoria;
    try {
        const usuario = await Colaborador.findOne({ where: { codigo: req.userId }, attributes: ['apelido'] });
        req._apelidoAuditoria = usuario ? String(usuario.apelido || '').slice(0, 20) : '';
    } catch (e) {
        req._apelidoAuditoria = '';
    }
    return req._apelidoAuditoria;
}

async function registrar(req, { tabela, entidade, registroId, acao, antes = null, depois = null, rotulos = {}, ignorar = [], descricao = '' }) {
    try {
        const alteracoes = diferencas(antes, depois, { rotulos, ignorar });
        // Alteração sem nenhum campo diferente não gera log
        if (acao === 'A' && alteracoes.length === 0) return;

        const codigo = String(helper.verificarDecodificarPk(registroId));
        const apelido = await apelidoDoUsuario(req);
        const ip = ipDaRequisicao(req);
        const { data, hora } = agora();
        const nome = descricao ? ` (${descricao})` : '';
        const campos = acao === 'A' ? `: ${alteracoes.map((c) => c.rotulo).join(', ')}` : '';
        const resumo = `${entidade} ${codigo}${nome} ${NOMES_ACAO[acao]}${campos}`.slice(0, 255);

        await LogAlteracao.create({
            data_hora: `${data} ${hora}`,
            usuario_id: parseInt(req.userId, 10) || 0,
            apelido,
            // Ações automáticas (ex.: aprovação pelo WhatsApp) e do aplicativo informam a origem no req
            origem: String(req.origemAuditoria || 'SAXWEB').slice(0, 20),
            ip,
            tabela,
            registro_id: codigo,
            acao,
            resumo,
            alteracoes: JSON.stringify(alteracoes),
        });

        // Resumo na tabela `log` do desktop, com o detalhe "campo: de → para" das alterações
        const detalhe = acao === 'A' ? '\n' + alteracoes.map((c) => `${c.rotulo}: ${c.de || '(vazio)'} -> ${c.para || '(vazio)'}`).join('\n') : '';
        await LogSistema.create({
            apelido,
            computador: (req.computadorAuditoria || `${req.origemAuditoria || 'SAXWEB'} ${ip}`).slice(0, 30),
            data,
            hora,
            acao,
            historico: `[${tabela}] ${resumo}${detalhe}`,
        });
    } catch (erro) {
        console.error('Auditoria: não foi possível gravar o log', tabela, registroId, erro.message || erro);
    }
}

/**
 * Linha avulsa na tabela `log` do desktop, com o texto no formato do próprio desktop (ex.: as baixas da
 * conciliação de cartões gravam as mesmas mensagens que o SAX desktop grava).
 */
async function logDesktop(req, acao, historico) {
    try {
        const { data, hora } = agora();
        await LogSistema.create({
            apelido: await apelidoDoUsuario(req),
            computador: (req.computadorAuditoria || `${req.origemAuditoria || 'SAXWEB'} ${ipDaRequisicao(req)}`).slice(0, 30),
            data, hora, acao, historico,
        });
    } catch (erro) {
        console.error('Auditoria: não foi possível gravar o log do desktop', erro.message || erro);
    }
}

module.exports = { registrar, diferencas, logDesktop };
