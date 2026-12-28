const LogAlteracao = require('../models/geral/log_alteracao');
const LogSistema = require('../models/geral/log_sistema');
const Colaborador = require('../models/vendas/colaborador');
const helper = require('./helper.util');
const contexto = require('./contexto_requisicao');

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
// A tabela `log` do desktop (MONITORAR.pas) usa 1 = Novo, 2 = Alterar, 3 = Excluir, 4 = Relatórios, 5 = Outros
// e lê a ação com AsInteger: as letras de log_alteracao viram o número correspondente.
const ACAO_DESKTOP = { I: '1', A: '2', E: '3' };
const acaoDesktop = (acao) => ACAO_DESKTOP[acao] || String(acao || '5');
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

async function usuarioDaAuditoria(req) {
    if (req && req._usuarioAuditoria !== undefined) return req._usuarioAuditoria;
    let resultado = { apelido: '', nome: '' };
    try {
        const usuario = await Colaborador.findOne({ where: { codigo: req && req.userId }, attributes: ['apelido', 'nome'] });
        if (usuario) {
            resultado = {
                apelido: String(usuario.apelido || '').trim().slice(0, 20),
                nome: String(usuario.nome || '').trim(),
            };
        }
    } catch (e) {
        resultado = { apelido: '', nome: '' };
    }
    if (req) req._usuarioAuditoria = resultado;
    return resultado;
}

function notaDeImpersonacao(req, alvo) {
    const ctx = contexto.atual();
    const acessadoPor = (req && req.acessadoPor) || (ctx && ctx.acessadoPor) || null;
    if (!acessadoPor) return '';
    const quem = String(acessadoPor.nome || acessadoPor.apelido || '').trim() || 'Supervisor';
    const conta = String((alvo && (alvo.nome || alvo.apelido)) || '').trim() || `usuário ${(req && req.userId) || ''}`.trim();
    return `Alteração feita por ${quem} utilizando a conta de ${conta}`;
}

function resumirComNota(base, nota, limite = 255) {
    if (!nota) return base.slice(0, limite);
    const sufixo = ` [${nota}]`;
    if (sufixo.length >= limite) return sufixo.slice(0, limite);
    const maxBase = limite - sufixo.length;
    const prefixo = base.length > maxBase ? `${base.slice(0, Math.max(0, maxBase - 1)).trimEnd()}…` : base;
    return `${prefixo}${sufixo}`;
}

/** Linhas de log_alteracao e da tabela `log` de uma ação (null quando não há o que registrar). */
function montarLinhas(req, { tabela, entidade, registroId, acao, antes = null, depois = null, rotulos = {}, ignorar = [], descricao = '' }, usuario) {
    const alteracoes = diferencas(antes, depois, { rotulos, ignorar });
    // Alteração sem nenhum campo diferente não gera log
    if (acao === 'A' && alteracoes.length === 0) return null;

    const codigo = String(helper.verificarDecodificarPk(registroId));
    const apelido = usuario.apelido;
    const nota = notaDeImpersonacao(req, usuario);
    const ip = ipDaRequisicao(req);
    const { data, hora } = agora();
    const nome = descricao ? ` (${descricao})` : '';
    const campos = acao === 'A' ? `: ${alteracoes.map((c) => c.rotulo).join(', ')}` : '';
    const resumo = resumirComNota(`${entidade} ${codigo}${nome} ${NOMES_ACAO[acao]}${campos}`, nota, 255);

    // Resumo na tabela `log` do desktop, com o detalhe "campo: de → para" das alterações
    const detalhe = acao === 'A' ? '\n' + alteracoes.map((c) => `${c.rotulo}: ${c.de || '(vazio)'} -> ${c.para || '(vazio)'}`).join('\n') : '';
    return {
        alteracao: {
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
        },
        sistema: {
            apelido,
            computador: (req.computadorAuditoria || `${req.origemAuditoria || 'SAXWEB'} ${ip}`).slice(0, 30),
            data,
            hora,
            acao: acaoDesktop(acao),
            historico: `[${tabela}] ${resumo}${detalhe}`,
        },
    };
}

async function registrar(req, opcoes) {
    try {
        const linhas = montarLinhas(req, opcoes, await usuarioDaAuditoria(req));
        if (!linhas) return;
        await LogAlteracao.create(linhas.alteracao);
        await LogSistema.create(linhas.sistema);
    } catch (erro) {
        console.error('Auditoria: não foi possível gravar o log', opcoes && opcoes.tabela, opcoes && opcoes.registroId, erro.message || erro);
    }
}

/**
 * Várias ações de uma vez (ex.: exportação de centenas de registros): o mesmo conteúdo de `registrar` para cada item,
 * com o usuário lido uma vez e as linhas gravadas em lote. Como em `registrar`, uma falha só vai para o console.
 */
async function registrarLote(req, lista) {
    try {
        const usuario = await usuarioDaAuditoria(req);
        const linhas = lista.map((opcoes) => montarLinhas(req, opcoes, usuario)).filter(Boolean);
        if (!linhas.length) return;
        await LogAlteracao.bulkCreate(linhas.map((l) => l.alteracao));
        await LogSistema.bulkCreate(linhas.map((l) => l.sistema));
    } catch (erro) {
        console.error('Auditoria: não foi possível gravar o log em lote', lista.length && lista[0].tabela, erro.message || erro);
    }
}

/**
 * Linha avulsa na tabela `log` do desktop, com o texto no formato do próprio desktop (ex.: as baixas da
 * conciliação de cartões gravam as mesmas mensagens que o SAX desktop grava).
 */
async function logDesktop(req, acao, historico) {
    try {
        const { data, hora } = agora();
        const usuario = await usuarioDaAuditoria(req);
        const nota = notaDeImpersonacao(req, usuario);
        const texto = nota ? `${historico} (${nota})` : historico;
        await LogSistema.create({
            apelido: usuario.apelido,
            computador: (req.computadorAuditoria || `${req.origemAuditoria || 'SAXWEB'} ${ipDaRequisicao(req)}`).slice(0, 30),
            data, hora, acao: acaoDesktop(acao), historico: texto,
        });
    } catch (erro) {
        console.error('Auditoria: não foi possível gravar o log do desktop', erro.message || erro);
    }
}

module.exports = { registrar, registrarLote, diferencas, logDesktop, notaDeImpersonacao, usuarioDaAuditoria, ipDaRequisicao };
