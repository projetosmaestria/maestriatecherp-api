const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const xkeychat = require('./xkeychat');

/*
 * XKEYchat — fila única dos envios de WhatsApp do SAX Web (${DB_PREFIX}_principal.xkeychat_envio).
 *
 *   enfileirar(lista, { usuarioId, lote })   grava os envios PENDENTES (com o anexo em xkeychat_envio_arquivo). Antes:
 *                                            empresa com o XKEYchat ativo, telefone válido e cliente sem o
 *                                            "Não receber mensagens por WhatsApp" (opt-out → BLOQUEADO, sem envio).
 *   processar({ ids, limite })               envia os pendentes vencidos (rotina a cada minuto com XKEYCHAT_AGENDADO=S,
 *                                            ou na hora, sem esperar, logo depois de enfileirar). Uma execução por vez
 *                                            por base (xkeychat_trava).
 *   atualizarPorWebhook(empresaId, corpo)    situação vinda do webhook (MESSAGE_UPDATED / MESSAGE_SENT).
 *   reenviar(ids) / cancelar(ids)            ações da tela de envios.
 *
 * Regras do envio (cada mensagem):
 *   - contato: criado sempre (o desktop só criava com o "nome do contato" preenchido), com o nome do modelo da
 *     integração (variáveis »A1 código, »A2 nome, »A3 apelido do cliente; »B1 código, »B2 documento, »B3 histórico do
 *     título) ou, com o modelo vazio, o nome do cliente; carteira do vendedor (cad_vend.CARTEIRA_HELENA_ID); o id do
 *     contato fica em cad_clie.HELENA_ID. Falha no contato não impede a mensagem;
 *   - atendente: o escolhido no envio, senão o do vendedor (cad_vend.HELENA_ID), senão o padrão da regra (o desktop
 *     mandava sempre o do vendedor no texto, mesmo com outro escolhido);
 *   - robô (chatbot): botId e botKey + options.enableBot; sem robô, atendente e equipe;
 *   - repetição: rede, tempo esgotado e 5xx → de novo em 10, 20, 40 e 80 minutos; depois FALHA. 429 (do XKEYchat ou
 *     do limitador) → volta para a fila depois da espera, sem contar tentativa. Outros 4xx e FAILED → FALHA na hora;
 *   - FALHA vira pendência de integração (pendencias_integracao, API XKEYCHAT, VALOR = "E<id do envio>"), apagada
 *     quando o envio dá certo depois;
 *   - finalizar atendimento (opcoes.finalizar_atendimento, regra da cobrança automática sem robô): depois da última
 *     mensagem do item (texto + boleto saem em dois envios), conclui no XKEYchat o atendimento aberto pelo envio; o
 *     resultado fica em FINALIZACAO. Sem o atendimento na resposta, tenta de novo quando o webhook trouxer a situação.
 */

const P = () => bancoEmpresa.prefixo();
const T = { envio: () => `${P()}_principal.xkeychat_envio`, arquivo: () => `${P()}_principal.xkeychat_envio_arquivo`, trava: () => `${P()}_principal.xkeychat_trava` };
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements) => db_principal.query(sql, { replacements });
const texto = (v) => String(v ?? '').trim();
const n = (v) => Number(v) || 0;

const ESPERAS_MIN = [10, 20, 40, 80];
const MAX_TENTATIVAS = ESPERAS_MIN.length + 1;
const LIMITE_POR_EXECUCAO = 200;
const SITUACOES = ['PENDENTE', 'ENVIANDO', 'ENVIADO', 'ENTREGUE', 'LIDO', 'FALHA', 'CANCELADO', 'BLOQUEADO'];
const NOMES_SITUACAO = {
    PENDENTE: 'Na fila', ENVIANDO: 'Enviando', ENVIADO: 'Enviada', ENTREGUE: 'Entregue', LIDO: 'Lida', FALHA: 'Falhou', CANCELADO: 'Cancelada', BLOQUEADO: 'Bloqueada (cliente não aceita)',
};
const ORIGENS = {
    cobranca_carta: 'Carta de cobrança', cobranca_boleto: 'Boleto (cobrança)', cobranca_automatica: 'Cobrança automática', link_pagamento: 'Link de pagamento',
    pedido: 'Pedido', orcamento: 'Orçamento', nfe: 'NF-e', mensagem: 'Mensagem avulsa', aniversario: 'Aniversariantes', cotacao: 'Cotação de compra',
    faturamento_app: 'Confirmação de faturamento (app)', reativacao: 'Reativação de clientes', retrabalho_termo: 'Termo de entrega (retrabalho)',
    pedagogico_faltas: 'Faltas de alunos (Pedagógico)',
};
const OBJETO_PENDENCIA = { ct_receb: 'CONTA_RECEBER', cad_nf: 'NOTA_FISCAL', pedido: 'PEDIDO_VENDA', orcamento: 'PEDIDO_VENDA', cad_forn: 'FORNECEDOR' };
const MOTIVO_OPT_OUT = 'O cliente pediu para não receber mensagens por WhatsApp (cadastro do cliente).';

/** Data e hora de agora em São Paulo (AAAA-MM-DD hh:mm:ss), deslocada em segundos. */
function agora(segundos = 0) {
    return new Date(Date.now() + segundos * 1000).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ').slice(0, 19);
}

// ------------------------------------------------------------------------------------------------ trava

/** Pega a trava da rotina (uma execução por vez na base). Devolve o dono ou null. */
async function travar(nome, segundos = 300) {
    const dono = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    await executar(`INSERT IGNORE INTO ${T.trava()} (NOME, DONO, ATE) VALUES (:nome, '', '2000-01-01 00:00:00')`, { nome });
    const [r] = await executar(`UPDATE ${T.trava()} SET DONO = :dono, ATE = :ate WHERE NOME = :nome AND (ATE < :agora OR DONO = '')`,
        { nome, dono, ate: agora(segundos), agora: agora() });
    return r && r.affectedRows === 1 ? dono : null;
}
async function liberar(nome, dono) {
    await executar(`UPDATE ${T.trava()} SET DONO = '', ATE = :agora WHERE NOME = :nome AND DONO = :dono`, { nome, dono, agora: agora() });
}

// ---------------------------------------------------------------------------------------------- opt-out

let semColunaOptOut = false;
/** Clientes (dos códigos) que pediram para não receber WhatsApp. */
async function clientesBloqueados(codigos) {
    const lista = [...new Set(codigos.map(n).filter(Boolean))];
    if (!lista.length || semColunaOptOut) return new Set();
    try {
        const linhas = await consultar(`SELECT CODIGO c FROM ${P()}_publico.cad_clie WHERE CODIGO IN (:lista) AND NAO_RECEBER_WHATSAPP = 'S'`, { lista });
        return new Set(linhas.map((l) => n(l.c)));
    } catch (erro) {
        if (/NAO_RECEBER_WHATSAPP/.test(erro.message)) { semColunaOptOut = true; return new Set(); }
        throw erro;
    }
}

// --------------------------------------------------------------------------------------------- enfileirar

/**
 * Grava os envios na fila. Cada item:
 *   { empresaId, origem, registroTabela, registroId, clienteId, fornecedorId, destinatario, telefone,
 *     texto | modelo: { id, parametros }, arquivo: { conteudo: Buffer, nome, tipo }, canal,
 *     opcoes: { atendente, equipe, robo, carteira, vendedor, ... }, cartaId, regraId }
 * Texto + arquivo sem modelo viram dois envios (o texto primeiro), como o desktop.
 * Devolve [{ indice, id, situacao: 'PENDENTE'|'BLOQUEADO'|'RECUSADO', motivo }].
 */
async function enfileirar(lista, { usuarioId = null, lote = null } = {}) {
    const resultado = [];
    const loteId = lote || crypto.randomUUID();
    const empresas = new Map();
    const bloqueados = await clientesBloqueados(lista.map((i) => i.clienteId));
    for (let i = 0; i < lista.length; i++) {
        const item = lista[i];
        const empresaId = n(item.empresaId);
        if (!empresas.has(empresaId)) empresas.set(empresaId, await xkeychat.ativo(empresaId));
        if (!empresas.get(empresaId)) { resultado.push({ indice: i, situacao: 'RECUSADO', motivo: `O MaestriaTech Chat não está ativo para a empresa ${empresaId}.` }); continue; }
        const tel = xkeychat.telefone(item.telefone);
        const base = {
            EMPRESA_ID: empresaId, ORIGEM: texto(item.origem).slice(0, 30), REGISTRO_TABELA: texto(item.registroTabela).slice(0, 40), REGISTRO_ID: n(item.registroId),
            CLIENTE_ID: n(item.clienteId) || null, FORNECEDOR_ID: n(item.fornecedorId) || null, DESTINATARIO: texto(item.destinatario).slice(0, 150),
            TELEFONE: tel, CANAL: xkeychat.telefone(item.canal) || null, OPCOES: JSON.stringify(item.opcoes || {}),
            CARTA_COBRANCA_ID: n(item.cartaId) || null, REGRA_COBRANCA_ID: n(item.regraId) || null, LOTE: loteId, USUARIO_ID: n(usuarioId) || null,
        };
        if (bloqueados.has(n(item.clienteId))) {
            const id = await inserir({ ...base, TIPO: 'TEXTO', TEXTO: item.texto || null, SITUACAO: 'BLOQUEADO', ERRO: MOTIVO_OPT_OUT });
            resultado.push({ indice: i, id, situacao: 'BLOQUEADO', motivo: MOTIVO_OPT_OUT });
            continue;
        }
        if (!tel) { resultado.push({ indice: i, situacao: 'RECUSADO', motivo: 'Celular inválido ou vazio no cadastro.' }); continue; }
        const partes = [];
        if (item.modelo && item.modelo.id) {
            partes.push({ TIPO: 'MODELO', MODELO_ID: texto(item.modelo.id).slice(0, 64), PARAMETROS: JSON.stringify(item.modelo.parametros || {}), TEXTO: item.texto || null, arquivo: item.arquivo });
        } else {
            if (texto(item.texto)) partes.push({ TIPO: 'TEXTO', TEXTO: item.texto });
            if (item.arquivo && item.arquivo.conteudo) partes.push({ TIPO: 'ARQUIVO', TEXTO: null, arquivo: item.arquivo });
        }
        if (!partes.length) { resultado.push({ indice: i, situacao: 'RECUSADO', motivo: 'Mensagem vazia.' }); continue; }
        const ids = [];
        for (const p of partes) {
            const { arquivo, ...campos } = p;
            const id = await inserir({ ...base, ...campos, ARQUIVO_NOME: arquivo ? texto(arquivo.nome).slice(0, 150) : null, ARQUIVO_TIPO: arquivo ? texto(arquivo.tipo || 'application/pdf').slice(0, 80) : null, SITUACAO: 'PENDENTE' });
            if (arquivo && arquivo.conteudo) await executar(`INSERT INTO ${T.arquivo()} (ENVIO_ID, CONTEUDO) VALUES (:id, :c)`, { id, c: Buffer.from(arquivo.conteudo) });
            ids.push(id);
        }
        resultado.push({ indice: i, id: ids[0], ids, situacao: 'PENDENTE' });
    }
    return resultado;
}

async function inserir(campos) {
    const c = { TEXTO: null, MODELO_ID: null, PARAMETROS: null, ARQUIVO_NOME: null, ARQUIVO_TIPO: null, ERRO: null, ...campos, DATA_CADASTRO: agora(), PROXIMA_TENTATIVA: agora() };
    const colunas = Object.keys(c);
    const [id] = await executar(`INSERT INTO ${T.envio()} (${colunas.join(', ')}) VALUES (${colunas.map((k) => `:${k}`).join(', ')})`, c);
    return n(id);
}

// ----------------------------------------------------------------------------------------------- contato

/** Nome do contato pelo modelo da integração (variáveis do desktop) ou, vazio, o nome do cliente. */
function nomeContato(modelo, dados) {
    const valores = { A1: dados.clienteId, A2: dados.nome, A3: dados.apelido, B1: dados.tituloId, B2: dados.documento, B3: dados.historico };
    const m = texto(modelo);
    if (!m) return texto(dados.nome) || texto(dados.apelido) || 'Cliente';
    const saida = m.replace(/»([AB][1-3])(\[\d{1,3}\])?/g, (_x, cod) => texto(valores[cod] === undefined || valores[cod] === null ? '' : valores[cod])).trim();
    return saida || texto(dados.nome) || 'Cliente';
}

/** Cria ou atualiza o contato do cliente no XKEYchat e grava o id em cad_clie.HELENA_ID. Nunca lança erro. */
async function garantirContato(conf, envio, opcoes) {
    if (!envio.CLIENTE_ID) return { ignorado: 'sem cliente' };
    try {
        const [c] = await consultar(`SELECT CODIGO, TRIM(NOME) nome, TRIM(APELIDO) apelido, CONVERT(HELENA_ID USING utf8) helena, VENDEDOR vendedor
            FROM ${P()}_publico.cad_clie WHERE CODIGO = :c`, { c: envio.CLIENTE_ID });
        if (!c) return { ignorado: 'cliente não encontrado' };
        let titulo = {};
        if (envio.REGISTRO_TABELA === 'ct_receb' && envio.REGISTRO_ID) {
            [titulo = {}] = await consultar(`SELECT CODIGO, TRIM(DOCUMENTO) documento, TRIM(HISTORICO) historico, VENDEDOR vendedor
                FROM ${bancoEmpresa.banco('financeiro')}.ct_receb WHERE CODIGO = :c`, { c: envio.REGISTRO_ID }).catch(() => [{}]);
        }
        const vendedor = n(opcoes.vendedor) || n(titulo.vendedor) || n(c.vendedor);
        let carteira = texto(opcoes.carteira);
        if (!carteira && vendedor) {
            const [v] = await consultar(`SELECT CONVERT(CARTEIRA_HELENA_ID USING utf8) carteira FROM ${P()}_publico.cad_vend WHERE CODIGO = :v`, { v: vendedor });
            carteira = texto(v && v.carteira);
        }
        const nome = nomeContato(conf.nomeContato, { clienteId: c.CODIGO, nome: c.nome, apelido: c.apelido, tituloId: titulo.CODIGO, documento: titulo.documento, historico: titulo.historico }).slice(0, 120);
        let id = texto(c.helena);
        const dados = { nome, telefone: envio.TELEFONE, carteira };
        if (id) {
            try { await xkeychat.atualizarContato(conf, id, dados); } catch (erro) { if (erro.status === 404) id = ''; else throw erro; }
        }
        if (!id) {
            const existente = await xkeychat.contatoPorTelefone(conf, envio.TELEFONE);
            if (existente) { id = texto(existente.id); await xkeychat.atualizarContato(conf, id, dados); } else id = texto(await xkeychat.criarContato(conf, dados));
        }
        if (id && id !== texto(c.helena)) await executar(`UPDATE ${P()}_publico.cad_clie SET HELENA_ID = :id WHERE CODIGO = :c`, { id, c: c.CODIGO });
        return { id, carteira };
    } catch (erro) {
        if (erro.status === 429) throw erro;
        return { erro: erro.message };
    }
}

/** Atendente: o escolhido, senão o do vendedor (cad_vend.HELENA_ID), senão o padrão. */
async function atendente(opcoes, envio) {
    if (texto(opcoes.atendente)) return texto(opcoes.atendente);
    const vendedor = n(opcoes.vendedor);
    if (vendedor) {
        const [v] = await consultar(`SELECT CONVERT(HELENA_ID USING utf8) a FROM ${P()}_publico.cad_vend WHERE CODIGO = :v`, { v: vendedor }).catch(() => []);
        if (v && texto(v.a)) return texto(v.a);
    }
    return texto(opcoes.atendente_padrao) || (envio && null);
}

// ------------------------------------------------------------------------------------------------ envio

function payload(envio, opcoes, extras) {
    const corpo = { to: envio.TELEFONE, body: {} };
    const de = envio.CANAL || extras.canalPadrao;
    if (de) corpo.from = de;
    if (texto(opcoes.robo)) {
        corpo.botId = texto(opcoes.robo);
        corpo.botKey = texto(opcoes.robo);
        corpo.options = { enableBot: true };
    } else {
        if (extras.atendente) corpo.user = { id: extras.atendente };
        if (texto(opcoes.equipe)) corpo.department = { id: texto(opcoes.equipe) };
    }
    if (envio.TIPO === 'MODELO') {
        corpo.body.templateId = envio.MODELO_ID;
        let parametros = {};
        try { parametros = JSON.parse(envio.PARAMETROS || '{}') || {}; } catch (e) { parametros = {}; }
        if (Object.keys(parametros).length) corpo.body.parameters = parametros;
    } else if (envio.TIPO === 'TEXTO') {
        corpo.body.text = envio.TEXTO;
    }
    if (extras.arquivoId) corpo.body.fileId = extras.arquivoId;
    return corpo;
}

async function pendencia(envio, erro) {
    const objeto = OBJETO_PENDENCIA[envio.REGISTRO_TABELA] || 'CLIENTE';
    const idObjeto = envio.REGISTRO_ID || envio.CLIENTE_ID || envio.FORNECEDOR_ID || envio.ID;
    const resultado = `XKEYchat: ${ORIGENS[envio.ORIGEM] || envio.ORIGEM} para ${envio.DESTINATARIO || envio.TELEFONE} não enviada - ${texto(erro)}`.slice(0, 2000);
    await executar(`INSERT INTO ${P()}_principal.pendencias_integracao (OBJETO, ID_OBJETO, DATA_CADASTRO, ID_USUARIO, DATA_INTEGRACAO, API, RESULTADO, PRIORIDADE, EMPRESA_ID, VALOR, CONTEUDO_JSON)
        VALUES (:objeto, :idObjeto, :agora, NULL, :agora, 'XKEYCHAT', :resultado, 1, :empresa, :valor, :json)
        ON DUPLICATE KEY UPDATE DATA_INTEGRACAO = VALUES(DATA_INTEGRACAO), RESULTADO = VALUES(RESULTADO)`,
    { objeto, idObjeto, agora: agora(), resultado, empresa: envio.EMPRESA_ID, valor: `E${envio.ID}`, json: JSON.stringify({ envio: envio.ID, origem: envio.ORIGEM }) }).catch((e) => {
        console.error('[MaestriaTech Chat] pendência de integração não gravada:', e.message);
    });
}
const apagarPendencia = (envio) => executar(`DELETE FROM ${P()}_principal.pendencias_integracao WHERE API = 'XKEYCHAT' AND VALOR = :valor`, { valor: `E${envio.ID}` }).catch(() => {});

/** Depois de enviado: marca os registros do desktop ligados ao envio (ct_receb_envios, cobranca_conta_receber). */
const registrosDo = (opcoes) => [opcoes.registros || {}, ...(Array.isArray(opcoes.registros_grupo) ? opcoes.registros_grupo : [])];
async function aoEnviar(envio, opcoes) {
    const fin = bancoEmpresa.banco('financeiro');
    const momento = agora();
    for (const reg of registrosDo(opcoes)) {
        if (n(reg.ct_receb_envios)) {
            await executar(`UPDATE ${fin}.ct_receb_envios SET STATUS = 'ENVIADO', DATA_ENVIO = :d, HORA_ENVIO = :h WHERE ID = :id`,
                { id: n(reg.ct_receb_envios), d: momento.slice(0, 10), h: momento.slice(11) }).catch(() => {});
        }
        if (n(reg.cobranca_conta_receber)) {
            await executar(`UPDATE ${fin}.cobranca_conta_receber SET DATA_ENVIADO = :m WHERE ID = :id`, { id: n(reg.cobranca_conta_receber), m: momento }).catch(() => {});
        }
    }
}
async function aoFalhar(envio, opcoes, erro) {
    for (const reg of registrosDo(opcoes)) {
        if (n(reg.cobranca_conta_receber)) {
            await executar(`UPDATE ${bancoEmpresa.banco('financeiro')}.cobranca_conta_receber SET MENSAGEM = :m WHERE ID = :id`,
                { id: n(reg.cobranca_conta_receber), m: `XKEYCHAT: ${texto(erro)}`.slice(0, 60000) }).catch(() => {});
        }
    }
}

// Canal do modelo de carta (WHATSAPP_OFICIAL_CHANNEL_ID) → telefone do canal; lista guardada por 10 minutos por conta
const cacheCanais = new Map();
async function telefoneDoCanal(conf, canalId) {
    if (!texto(canalId)) return '';
    const chave = xkeychat.chaveConta(conf);
    let c = cacheCanais.get(chave);
    if (!c || Date.now() - c.em > 10 * 60 * 1000) {
        try { c = { em: Date.now(), lista: await xkeychat.canais(conf) }; cacheCanais.set(chave, c); } catch (e) { if (e.status === 429) throw e; return ''; }
    }
    const canal = c.lista.find((x) => x.id === texto(canalId));
    return canal ? xkeychat.telefone(canal.telefone) || '' : '';
}

/** Troca os endereços (http/https) do texto pelo aviso de link oculto. */
const ocultarLinks = (valor) => String(valor || '').replace(/https?:\/\/[^\s]+/g, '[link pessoal enviado, oculto por segurança]');

const opcoesDo = (envio) => { try { return JSON.parse(envio.OPCOES || '{}') || {}; } catch (e) { return {}; } };

// ------------------------------------------------------------------------------------ finalizar atendimento

const FINALIZANDO = 'Finalizando...';
const temColunaFinalizacao = () => require('../ppcp/roteiro').temColuna(T.envio(), 'FINALIZACAO');
/** Partes do mesmo item (texto + arquivo viram dois envios do mesmo lote, documento e telefone). */
const PARTES = 'LOTE = :lote AND REGISTRO_TABELA = :tab AND REGISTRO_ID = :reg AND TELEFONE = :tel';
const partes = (envio) => ({ lote: envio.LOTE, tab: envio.REGISTRO_TABELA, reg: envio.REGISTRO_ID, tel: envio.TELEFONE });
const gravarFinalizacao = (id, valor) => executar(`UPDATE ${T.envio()} SET FINALIZACAO = :f WHERE ID = :id`, { id, f: valor === null ? null : texto(valor).slice(0, 255) });

/**
 * Conclui o atendimento aberto pelo envio quando a regra pede (opcoes.finalizar_atendimento). Nunca lança erro: o envio
 * já foi feito; o resultado fica em FINALIZACAO ("Finalizado" / "Não finalizado: motivo"). sessaoId: o que a resposta
 * ou o webhook trouxe. Devolve o texto gravado (ou null quando não se aplica / fica para depois).
 */
async function finalizarSePreciso(envio, opcoes, { sessaoId = null, conf = null } = {}) {
    if (!opcoes.finalizar_atendimento || texto(opcoes.robo) || !envio.LOTE) return null;
    if (!(await temColunaFinalizacao())) return null;
    try {
        // Só depois da última parte do item: a anterior fica registrada e a última conclui
        const [depois] = await consultar(`SELECT COUNT(*) q FROM ${T.envio()} WHERE ${PARTES} AND ID > :id AND SITUACAO IN ('PENDENTE', 'ENVIANDO')`, { ...partes(envio), id: envio.ID });
        if (n(depois && depois.q)) {
            await gravarFinalizacao(envio.ID, 'Fica para a última mensagem do envio.');
            return null;
        }
        // Uma tentativa por vez (a fila e o webhook podem chegar juntos)
        const [r] = await executar(`UPDATE ${T.envio()} SET FINALIZACAO = :f WHERE ID = :id AND (FINALIZACAO IS NULL OR FINALIZACAO = 'Fica para a última mensagem do envio.')`, { id: envio.ID, f: FINALIZANDO });
        if (!r || r.affectedRows !== 1) return null;
        conf = conf || await xkeychat.confAtiva(envio.EMPRESA_ID);
        let sessao = texto(sessaoId) || texto(envio.SESSAO_ID);
        if (!sessao && envio.MENSAGEM_ID) sessao = texto((await xkeychat.dadosDaMensagem(conf, envio.MENSAGEM_ID)).sessaoId);
        if (!sessao) {
            // O XKEYchat ainda não ligou a mensagem a um atendimento: o webhook da situação tenta de novo
            await gravarFinalizacao(envio.ID, null);
            return null;
        }
        if (sessao !== texto(envio.SESSAO_ID)) await executar(`UPDATE ${T.envio()} SET SESSAO_ID = :s WHERE ID = :id`, { id: envio.ID, s: sessao });
        // Data da primeira mensagem do item, pelo relógio do XKEYchat
        const [primeira] = await consultar(`SELECT MENSAGEM_ID m FROM ${T.envio()} WHERE ${PARTES} AND MENSAGEM_ID IS NOT NULL ORDER BY ID LIMIT 1`, partes(envio));
        const primeiraMensagemEm = primeira && texto(primeira.m) ? (await xkeychat.dadosDaMensagem(conf, primeira.m)).criadaEm : null;
        const res = await xkeychat.finalizarAtendimento(conf, sessao, { primeiraMensagemEm });
        const valor = res.finalizado ? 'Finalizado' : `Não finalizado: ${res.motivo}.`;
        await gravarFinalizacao(envio.ID, valor);
        return valor;
    } catch (erro) {
        // 429/indisponível: volta a "não tentado" para o webhook tentar de novo; demais erros ficam registrados
        const temporario = erro.status === 429 || erro.desligado || !erro.status || erro.status >= 500;
        const valor = temporario ? null : `Não finalizado: ${texto(erro.message) || 'erro desconhecido'}`;
        await gravarFinalizacao(envio.ID, valor).catch(() => {});
        if (!temporario) console.error(`[xkeychat] envio ${envio.ID}: atendimento não finalizado:`, erro.message);
        return valor;
    }
}

/** Pelo webhook ou "Atualizar situação": tenta concluir o atendimento que ficou para depois. */
async function finalizarPendente(envioId, sessaoId = null) {
    try {
        const [envio] = await consultar(`SELECT * FROM ${T.envio()} WHERE ID = :id`, { id: n(envioId) });
        if (!envio || !['ENVIADO', 'ENTREGUE', 'LIDO'].includes(envio.SITUACAO)) return null;
        const opcoes = opcoesDo(envio);
        if (!opcoes.finalizar_atendimento || (envio.FINALIZACAO !== null && envio.FINALIZACAO !== undefined)) return null;
        return await finalizarSePreciso(envio, opcoes, { sessaoId });
    } catch (erro) {
        console.error(`[xkeychat] envio ${envioId}: conclusão do atendimento pendente:`, erro.message);
        return null;
    }
}

/** Envia um envio já reivindicado (situação ENVIANDO). Devolve a situação final. */
async function enviarUm(envio) {
    const opcoes = opcoesDo(envio);
    const tentativa = n(envio.TENTATIVAS) + 1;
    try {
        if (envio.CLIENTE_ID && (await clientesBloqueados([envio.CLIENTE_ID])).size) {
            await executar(`UPDATE ${T.envio()} SET SITUACAO = 'BLOQUEADO', ERRO = :e, DATA_SITUACAO = :a WHERE ID = :id`, { id: envio.ID, e: MOTIVO_OPT_OUT, a: agora() });
            return 'BLOQUEADO';
        }
        const conf = await xkeychat.confAtiva(envio.EMPRESA_ID);
        await garantirContato(conf, envio, opcoes);
        let arquivoId = null;
        if (envio.ARQUIVO_NOME) {
            const [a] = await consultar(`SELECT CONTEUDO c FROM ${T.arquivo()} WHERE ENVIO_ID = :id`, { id: envio.ID });
            if (!a) throw new xkeychat.ErroXkeychat('O anexo do envio não existe mais.', 400);
            arquivoId = await xkeychat.enviarArquivo(conf, a.c, envio.ARQUIVO_NOME, envio.ARQUIVO_TIPO || 'application/pdf');
        }
        const canalPadrao = (await telefoneDoCanal(conf, opcoes.canal_id)) || (conf.canal ? xkeychat.telefone(conf.canal) || conf.canal : '');
        const r = await xkeychat.enviarMensagem(conf, payload(envio, opcoes, { canalPadrao, atendente: await atendente(opcoes, envio), arquivoId }));
        if (texto(r.status).toUpperCase() === 'FAILED') throw new xkeychat.ErroXkeychat(`O MaestriaTech Chat recusou a mensagem: ${r.falha || 'FAILED'}`, 422);
        await executar(`UPDATE ${T.envio()} SET SITUACAO = 'ENVIADO', TENTATIVAS = :t, MENSAGEM_ID = :m, SESSAO_ID = :s, ERRO = NULL, DATA_ENVIO = :a, DATA_SITUACAO = :a, PROXIMA_TENTATIVA = NULL
            WHERE ID = :id`, { id: envio.ID, t: tentativa, m: r.id, s: r.sessionId, a: agora() });
        await executar(`DELETE FROM ${T.arquivo()} WHERE ENVIO_ID = :id`, { id: envio.ID });
        // Link pessoal (ex.: cotação de compra ao fornecedor): depois de enviado, o histórico guarda o texto sem o endereço
        if (opcoes.ocultar_links && envio.TEXTO) {
            await executar(`UPDATE ${T.envio()} SET TEXTO = :t WHERE ID = :id`, { id: envio.ID, t: ocultarLinks(envio.TEXTO) });
        }
        await apagarPendencia(envio);
        await aoEnviar(envio, opcoes);
        await finalizarSePreciso({ ...envio, MENSAGEM_ID: r.id, SESSAO_ID: r.sessionId }, opcoes, { sessaoId: r.sessionId, conf });
        return 'ENVIADO';
    } catch (erro) {
        const msg = texto(erro.message) || 'erro desconhecido';
        if (erro.status === 429 || erro.desligado) {
            const segundos = erro.desligado ? 600 : Math.max(n(erro.esperaSegundos), 5);
            await executar(`UPDATE ${T.envio()} SET SITUACAO = 'PENDENTE', ERRO = :e, PROXIMA_TENTATIVA = :p WHERE ID = :id`, { id: envio.ID, e: msg, p: agora(segundos) });
            return 'PENDENTE';
        }
        const temporario = !erro.configuracao && (!erro.status || erro.status === 408 || erro.status >= 500);
        if (temporario && tentativa < MAX_TENTATIVAS) {
            await executar(`UPDATE ${T.envio()} SET SITUACAO = 'PENDENTE', TENTATIVAS = :t, ERRO = :e, PROXIMA_TENTATIVA = :p WHERE ID = :id`,
                { id: envio.ID, t: tentativa, e: msg, p: agora(ESPERAS_MIN[tentativa - 1] * 60) });
            return 'PENDENTE';
        }
        await executar(`UPDATE ${T.envio()} SET SITUACAO = 'FALHA', TENTATIVAS = :t, ERRO = :e, DATA_SITUACAO = :a, PROXIMA_TENTATIVA = NULL WHERE ID = :id`,
            { id: envio.ID, t: tentativa, e: msg, a: agora() });
        await pendencia({ ...envio }, msg);
        await aoFalhar(envio, opcoes, msg);
        return 'FALHA';
    }
}

/**
 * Envia os pendentes vencidos (ou só os ids). Uma execução por vez por base: com a trava ocupada devolve { ocupado: true }.
 */
async function processar({ ids = null, limite = LIMITE_POR_EXECUCAO } = {}) {
    const dono = await travar('fila', 600);
    if (!dono) return { ocupado: true };
    const contagem = { ENVIADO: 0, PENDENTE: 0, FALHA: 0, BLOQUEADO: 0 };
    try {
        const filtroIds = ids && ids.length ? 'AND ID IN (:ids)' : '';
        const maximo = Math.min(n(limite) || LIMITE_POR_EXECUCAO, 1000);
        let processados = 0;
        const vistos = new Set();
        // Repete enquanto houver pendente vencido (o que entrou na fila durante a execução também sai), até o máximo
        while (processados < maximo) {
            const lista = (await consultar(`SELECT * FROM ${T.envio()} WHERE SITUACAO = 'PENDENTE' AND (PROXIMA_TENTATIVA IS NULL OR PROXIMA_TENTATIVA <= :agora) ${filtroIds}
                ORDER BY ID LIMIT ${maximo - processados}`, { agora: agora(), ids: (ids || []).map(n) })).filter((e) => !vistos.has(e.ID));
            if (!lista.length) break;
            for (const envio of lista) {
                vistos.add(envio.ID);
                const [r] = await executar(`UPDATE ${T.envio()} SET SITUACAO = 'ENVIANDO' WHERE ID = :id AND SITUACAO = 'PENDENTE'`, { id: envio.ID });
                if (!r || r.affectedRows !== 1) continue;
                const s = await enviarUm(envio);
                contagem[s] = (contagem[s] || 0) + 1;
                processados += 1;
            }
        }
        // Envio que ficou "Enviando" (queda da API no meio): volta para a fila depois de 15 minutos
        await executar(`UPDATE ${T.envio()} SET SITUACAO = 'PENDENTE', PROXIMA_TENTATIVA = :agora WHERE SITUACAO = 'ENVIANDO' AND DATA_CADASTRO < :limite
            AND (DATA_SITUACAO IS NULL OR DATA_SITUACAO < :limite)`, { agora: agora(), limite: agora(-15 * 60) });
        return { ...contagem, processados };
    } finally {
        await liberar('fila', dono);
    }
}

/** Dispara o processamento sem esperar (logo depois de enfileirar), na mesma base da requisição. */
function processarAgora(ids, tentativa = 0) {
    // setImmediate/setTimeout mantêm o contexto da requisição (empresa/banco) — utils/contexto_requisicao.js.
    // Fila ocupada (outra execução): tenta de novo em 3 s, até 10 vezes (a rotina agendada pega o que sobrar)
    const rodar = () => processar({ ids }).then((r) => {
        if (r && r.ocupado && tentativa < 10) processarAgora(ids, tentativa + 1);
    }).catch((erro) => console.error('[MaestriaTech Chat] fila:', erro.message));
    if (tentativa) setTimeout(rodar, 3000); else setImmediate(rodar);
}

// ---------------------------------------------------------------------------------------------- webhook

const ORDEM = { ENVIADO: 1, ENTREGUE: 2, LIDO: 3 };
const DO_XKEYCHAT = { SENT: 'ENVIADO', QUEUED: 'ENVIADO', SAVED: 'ENVIADO', PROCESSING: 'ENVIADO', DELIVERED: 'ENTREGUE', READ: 'LIDO', FAILED: 'FALHA' };

/** Situação da mensagem pelo webhook (MESSAGE_UPDATED, MESSAGE_SENT). Devolve o que fez; nunca lança erro. */
async function atualizarPorWebhook(empresaId, corpo) {
    try {
        const evento = texto(corpo && (corpo.eventType || corpo.event)).toUpperCase();
        if (!['MESSAGE_UPDATED', 'MESSAGE_SENT', 'MESSAGE_STATUS_UPDATED'].includes(evento)) return { ignorado: `evento ${evento || 'sem tipo'}` };
        const c = (corpo && corpo.content) || {};
        const msg = (c.message && c.message.id ? c.message : c);
        const id = texto(msg.id);
        const status = texto(msg.status || c.status).toUpperCase();
        if (!id || !DO_XKEYCHAT[status]) return { ignorado: 'mensagem sem id ou situação' };
        const r = await aplicarSituacao(empresaId, id, status, msg.failureReason || msg.failedReason || c.failureReason || null);
        if (r && r.envio && status !== 'FAILED') await finalizarPendente(r.envio, texto(msg.sessionId || c.sessionId) || null);
        return r;
    } catch (erro) {
        console.error('[MaestriaTech Chat] webhook de situação:', erro.message);
        return { erro: erro.message };
    }
}

async function aplicarSituacao(empresaId, mensagemId, status, falha) {
    const [envio] = await consultar(`SELECT * FROM ${T.envio()} WHERE MENSAGEM_ID = :m ${empresaId ? 'AND EMPRESA_ID = :e' : ''} ORDER BY ID DESC LIMIT 1`, { m: mensagemId, e: n(empresaId) });
    if (!envio) return { ignorado: 'envio não encontrado' };
    const nova = DO_XKEYCHAT[status];
    if (nova === 'FALHA') {
        if (['FALHA', 'CANCELADO'].includes(envio.SITUACAO)) return { envio: envio.ID, situacao: envio.SITUACAO };
        const erro = `O WhatsApp não entregou a mensagem${falha ? `: ${texto(falha)}` : ''}.`;
        await executar(`UPDATE ${T.envio()} SET SITUACAO = 'FALHA', ERRO = :e, DATA_SITUACAO = :a WHERE ID = :id`, { id: envio.ID, e: erro.slice(0, 2000), a: agora() });
        await pendencia(envio, erro);
        return { envio: envio.ID, situacao: 'FALHA' };
    }
    if ((ORDEM[nova] || 0) <= (ORDEM[envio.SITUACAO] || 0) || !ORDEM[envio.SITUACAO]) return { envio: envio.ID, situacao: envio.SITUACAO };
    await executar(`UPDATE ${T.envio()} SET SITUACAO = :s, DATA_SITUACAO = :a WHERE ID = :id`, { id: envio.ID, s: nova, a: agora() });
    return { envio: envio.ID, situacao: nova };
}

/** Consulta a situação no XKEYchat (botão "Atualizar situação"). */
async function consultarSituacao(id) {
    const [envio] = await consultar(`SELECT * FROM ${T.envio()} WHERE ID = :id`, { id: n(id) });
    if (!envio || !envio.MENSAGEM_ID) return { ignorado: 'sem mensagem no MaestriaTech Chat' };
    const conf = await xkeychat.confAtiva(envio.EMPRESA_ID);
    const r = await xkeychat.situacaoMensagem(conf, envio.MENSAGEM_ID);
    if (!DO_XKEYCHAT[texto(r.status).toUpperCase()]) return { envio: envio.ID, situacao: envio.SITUACAO };
    const res = await aplicarSituacao(envio.EMPRESA_ID, envio.MENSAGEM_ID, texto(r.status).toUpperCase(), r.falha);
    if (texto(r.status).toUpperCase() !== 'FAILED') await finalizarPendente(envio.ID);
    return res;
}

// --------------------------------------------------------------------------------------------- ações

/** Volta para a fila os envios com falha ou cancelados (tudo ou nada: outros respondem a lista). */
async function reenviar(ids) {
    const lista = await consultar(`SELECT ID, SITUACAO, ARQUIVO_NOME, (SELECT COUNT(*) FROM ${T.arquivo()} a WHERE a.ENVIO_ID = e.ID) anexo FROM ${T.envio()} e WHERE ID IN (:ids)`, { ids: ids.map(n) });
    const invalidos = lista.filter((e) => !['FALHA', 'CANCELADO'].includes(e.SITUACAO) || (e.ARQUIVO_NOME && !n(e.anexo)));
    if (invalidos.length) return { invalidos: invalidos.map((e) => ({ id: e.ID, situacao: e.SITUACAO, motivo: e.ARQUIVO_NOME && !n(e.anexo) ? 'o anexo não existe mais' : `situação ${NOMES_SITUACAO[e.SITUACAO] || e.SITUACAO}` })) };
    await executar(`UPDATE ${T.envio()} SET SITUACAO = 'PENDENTE', TENTATIVAS = 0, PROXIMA_TENTATIVA = :a, ERRO = NULL WHERE ID IN (:ids)`, { ids: lista.map((e) => e.ID), a: agora() });
    return { reenviados: lista.map((e) => e.ID) };
}

/** Cancela os envios ainda na fila (PENDENTE). */
async function cancelar(ids) {
    const lista = await consultar(`SELECT ID, SITUACAO FROM ${T.envio()} WHERE ID IN (:ids)`, { ids: ids.map(n) });
    const invalidos = lista.filter((e) => e.SITUACAO !== 'PENDENTE');
    if (invalidos.length) return { invalidos: invalidos.map((e) => ({ id: e.ID, situacao: e.SITUACAO, motivo: `situação ${NOMES_SITUACAO[e.SITUACAO] || e.SITUACAO}` })) };
    await executar(`UPDATE ${T.envio()} SET SITUACAO = 'CANCELADO', DATA_SITUACAO = :a, PROXIMA_TENTATIVA = NULL WHERE ID IN (:ids) AND SITUACAO = 'PENDENTE'`, { ids: lista.map((e) => e.ID), a: agora() });
    await executar(`DELETE FROM ${T.arquivo()} WHERE ENVIO_ID IN (:ids)`, { ids: lista.map((e) => e.ID) });
    return { cancelados: lista.map((e) => e.ID) };
}

module.exports = {
    SITUACOES, NOMES_SITUACAO, ORIGENS, MOTIVO_OPT_OUT, ESPERAS_MIN, MAX_TENTATIVAS,
    enfileirar, processar, processarAgora, atualizarPorWebhook, consultarSituacao, reenviar, cancelar, clientesBloqueados, travar, liberar,
    finalizarPendente,
    _interno: { nomeContato, payload, enviarUm, agora, garantirContato, atendente, aplicarSituacao, ocultarLinks, finalizarSePreciso },
};
