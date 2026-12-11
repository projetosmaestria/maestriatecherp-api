const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const carta = require('../financeiro/cobranca/carta');
const dados = require('../financeiro/cobranca/dados');
const boletoPdf = require('../financeiro/cobranca/boleto_pdf');
const diasUteis = require('../financeiro/remessa_pagamento/dias_uteis');
const xkeychat = require('./xkeychat');
const fila = require('./xkeychat_fila');

/*
 * Cobrança por WhatsApp pelo XKEYchat: montagem das mensagens (manual e automática) e a cobrança automática do SAX Web.
 *
 * Cobrança automática (desktop: _Shared/objetos/uCobrancaAutomatica.pas, rodando no ServiceIntegracao da Xkey):
 *   - regras em ${DB_PREFIX}_principal.parametros_cobranca_automatica (a empresa é a do modelo de carta da regra);
 *   - ligada por empresa em xkeychat_configuracao.COBRANCA_AUTOMATICA (com horário de início e fim);
 *   - TRAVA DO DESKTOP (sem alterar o desktop): o serviço do desktop pula a regra com ATIVO <> 'S' (uCobrancaAutomatica,
 *     "if parametro.Ativo <> 'S' then continue"). Ao ligar a cobrança na web, as regras de WhatsApp da empresa passam
 *     a ATIVO = 'N' e a situação de verdade fica em SAXWEB_ATIVO; ao desligar, ATIVO volta ao valor de SAXWEB_ATIVO.
 *     A cada execução a web confere de novo (regra reativada ou criada no desktop é assumida: SAXWEB_ATIVO recebe o
 *     ATIVO e ATIVO volta a 'N'). Regras de e-mail (EMAIL_HTML) e de cartório (TODOS_TIPOS_RECEBIMENTO = 'C') ficam
 *     com o desktop. Mesmo que as duas pontas rodem, o título não é cobrado duas vezes no dia: a web grava
 *     cobranca_conta_receber com a mesma DESCRICAO_PARAMETRO_COBRANCA que o desktop confere.
 *   - uma execução por dia por empresa, dentro do horário, uma por vez (xkeychat_trava); com XKEYCHAT_AGENDADO=S.
 * Diferenças do desktop (de propósito): só os títulos da empresa da regra (o desktop pegava os de todas as empresas);
 * contato criado sempre; atendente certo; erros na tela de envios e em Pendências de integração.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements) => db_principal.query(sql, { replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim();
const { agora } = fila._interno;
const hoje = () => agora().slice(0, 10);
const somarDias = (iso, dias) => new Date(Date.parse(`${iso}T12:00:00Z`) + dias * 86400000).toISOString().slice(0, 10);

/** FINALIZAR_ATENDIMENTO só existe depois do script_xkeychat_finalizar_atendimento.sql. */
const temColunaFinalizar = () => require('../ppcp/roteiro').temColuna(`${PRI()}.parametros_cobranca_automatica`, 'FINALIZAR_ATENDIMENTO');
/** Regra com robô (chatbot) não finaliza: concluir o atendimento interromperia o robô. */
const finalizaAtendimento = (r) => r.FINALIZAR_ATENDIMENTO === 'S' && !t(r.CHATBOT_HELENA_ID);

/** Descrição da regra como o desktop grava em cobranca_conta_receber (TParametrosCobrancaAutomatica.toString). */
const descricaoRegra = (r) => `Dias: ${n(r.QUANTIDADE_DIAS)} ${t(r.CONDICAO)} Carta de Cobrança: ${n(r.CARTA_COBRANCA_ID)}`;

// ------------------------------------------------------------------------------------ montar as mensagens

/**
 * Itens da fila para cobrar um grupo de títulos do mesmo cliente (agrupado = uma mensagem com os boletos juntos).
 * modelo: carta.modelo(); anexarBoleto: manda o PDF da 2ª via (modelo aprovado: só com "anexo boleto" no modelo).
 * Devolve { item, motivo } (motivo = não dá para enviar).
 */
async function itemDaCobranca({ titulos, modelo, anexarBoleto, origem, apoio, opcoes = {}, regraId = null }) {
    const x = titulos[0];
    const cli = apoio.clientes.get(n(x.cliente)) || {};
    const destinatario = t(cli.nome) || t(cli.apelido);
    const base = {
        empresaId: n(x.filial), origem, registroTabela: 'ct_receb', registroId: n(x.codigo), clienteId: n(x.cliente), destinatario, telefone: cli.celular,
        cartaId: modelo ? modelo.id : null, regraId, opcoes: { vendedor: n(x.vendedor), canal_id: modelo && modelo.canal_id, ...opcoes, titulos: titulos.map((y) => n(y.codigo)) },
    };
    let arquivo = null;
    const querBoleto = modelo && modelo.modelo_aprovado ? (anexarBoleto && modelo.anexo_boleto) : anexarBoleto;
    if (querBoleto) {
        const comBoleto = titulos.filter((y) => !dados.motivoSemBoleto(y));
        if (comBoleto.length) {
            const pdf = await boletoPdf.gerar(comBoleto.map((y) => dados.montarBoleto(y, apoio)), { titulo: `Boleto ${t(x.documento)}` });
            const nome = titulos.length > 1 ? `boletos-${n(x.cliente)}.pdf` : `${n(x.codigo)}-${t(x.documento).replace(/[^\w.-]+/g, '_') || 'boleto'}.pdf`;
            arquivo = { conteudo: pdf, nome, tipo: 'application/pdf' };
        }
    }
    if (modelo && modelo.modelo_aprovado) {
        if (!modelo.template_id) return { motivo: `O modelo "${modelo.descricao}" não tem o modelo aprovado do MaestriaTech Chat escolhido.` };
        return { item: { ...base, modelo: { id: modelo.template_id, parametros: await carta.parametrosDoModelo(modelo, x) }, texto: modelo.template_nome || null, arquivo } };
    }
    let texto = modelo ? await carta.cartaDoTitulo(modelo, x) : '';
    if (!modelo) {
        const b = arquivo ? dados.montarBoleto(x, apoio) : null;
        texto = b ? `Olá, ${t(b.pagador.nome)}.\n\nSegue em anexo o boleto do documento ${b.documento}, no valor de R$ ${b.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}, com vencimento em ${b.vencimento.split('-').reverse().join('/')}.\n\nLinha digitável: ${boletoPdf.linhaFormatada(b.linha_digitavel)}\n\n${b.beneficiario.nome}` : '';
    }
    if (!t(texto) && !arquivo) return { motivo: 'Mensagem vazia (modelo sem texto e título sem boleto).' };
    return { item: { ...base, texto: t(texto) ? String(texto).replace(/\r\n/g, '\n') : null, arquivo } };
}

// ---------------------------------------------------------------------------------- configuração e regras

async function configuracao(empresaId) {
    const [c] = await consultar(`SELECT EMPRESA_ID, COBRANCA_AUTOMATICA, TIME_FORMAT(HORA_INICIO, '%H:%i') HORA_INICIO, TIME_FORMAT(HORA_FIM, '%H:%i') HORA_FIM,
        DATE_FORMAT(ULTIMA_COBRANCA, '%Y-%m-%d') ULTIMA_COBRANCA, DATE_FORMAT(ULTIMA_EXECUCAO, '%Y-%m-%d %H:%i:%s') ULTIMA_EXECUCAO, ULTIMA_MENSAGEM
        FROM ${PRI()}.xkeychat_configuracao WHERE EMPRESA_ID = :e`, { e: n(empresaId) });
    return {
        empresa_id: n(empresaId), ligada: !!(c && c.COBRANCA_AUTOMATICA === 'S'), hora_inicio: (c && c.HORA_INICIO) || '09:00', hora_fim: (c && c.HORA_FIM) || '18:00',
        ultima_cobranca: (c && c.ULTIMA_COBRANCA) || null, ultima_execucao: (c && c.ULTIMA_EXECUCAO) || null, ultima_mensagem: (c && c.ULTIMA_MENSAGEM) || '',
    };
}

/** Regras da empresa (as do modelo de carta da empresa). */
async function regras(empresaId) {
    const linhas = await consultar(`SELECT p.*, c.FORMATO formato, TRIM(c.DESCRICAO) carta_descricao,
        (SELECT GROUP_CONCAT(tr.TIPO_RECEBIMENTO_ID) FROM ${PRI()}.parametros_cobranca_automatica_tipo_recebimento tr WHERE tr.PARAMETROS_COBRANCA_AUTOMATICA_ID = p.ID) tipos
        FROM ${PRI()}.parametros_cobranca_automatica p JOIN ${PRI()}.configuracao_carta_cobranca c ON c.ID = p.CARTA_COBRANCA_ID
        WHERE c.FILIAL = :e ORDER BY p.ID`, { e: n(empresaId) });
    return linhas.map((r) => {
        const daWeb = carta.FORMATOS_WHATSAPP.includes(r.formato) && r.TODOS_TIPOS_RECEBIMENTO !== 'C';
        return {
            id: n(r.ID), carta: n(r.CARTA_COBRANCA_ID), carta_descricao: r.carta_descricao, formato: r.formato, formato_nome: carta.FORMATOS[r.formato] || r.formato,
            dias: n(r.QUANTIDADE_DIAS), condicao: r.CONDICAO || 'DEPOIS', parametro: r.PARAMETRO || 'VENCIMENTO',
            ativo: r.SAXWEB_ATIVO === null || r.SAXWEB_ATIVO === undefined ? r.ATIVO : r.SAXWEB_ATIVO, ativo_desktop: r.ATIVO, na_web: r.SAXWEB_ATIVO !== null && r.SAXWEB_ATIVO !== undefined,
            anexar_boleto: r.ANEXAR_BOLETO === 'S' ? 'S' : 'N', todos_tipos: r.TODOS_TIPOS_RECEBIMENTO || 'S', tipos: t(r.tipos) ? t(r.tipos).split(',').map(n) : [],
            agrupa: r.AGRUPA_TITULOS === 'S' ? 'S' : 'N', dias_uteis: r.ENVIO_EM_DIAS === 'UTEIS' ? 'S' : 'N', retroativo: r.ENVIO_RETROATIVO === 'S' ? 'S' : 'N',
            atendente: t(r.USUARIO_HELENA_ID), atendente_nome: t(r.USUARIO_HELENA_DESCRICAO), equipe: t(r.EQUIPE_HELENA_ID), equipe_nome: t(r.EQUIPE_HELENA_DESCRICAO),
            robo: t(r.CHATBOT_HELENA_ID), robo_nome: t(r.CHATBOT_HELENA_DESCRICAO), descricao: descricaoRegra(r),
            finalizar_atendimento: finalizaAtendimento(r) ? 'S' : 'N',
            pela_web: daWeb, motivo_desktop: daWeb ? '' : (r.formato === 'EMAIL_HTML' ? 'Regra de e-mail: continua no MaestriaTech desktop.' : 'Regra de cartório: continua no MaestriaTech desktop.'),
        };
    });
}

/** Regras de WhatsApp (não cartório) da empresa — as que a web assume. */
const condicaoRegrasWeb = () => `c.FILIAL = :e AND c.FORMATO IN ('WHATSAPP_TEXT', 'WHATSAPP_OFICIAL', 'WHATSAPP_MODELO_MENSAGEM') AND IFNULL(p.TODOS_TIPOS_RECEBIMENTO, 'S') <> 'C'`;

/** Trava do desktop: regras de WhatsApp da empresa com ATIVO = 'N' e a situação em SAXWEB_ATIVO (também assume as reativadas no desktop). */
async function assumirRegras(empresaId) {
    await executar(`UPDATE ${PRI()}.parametros_cobranca_automatica p JOIN ${PRI()}.configuracao_carta_cobranca c ON c.ID = p.CARTA_COBRANCA_ID
        SET p.SAXWEB_ATIVO = IF(p.SAXWEB_ATIVO IS NULL OR p.ATIVO = 'S', p.ATIVO, p.SAXWEB_ATIVO), p.ATIVO = 'N'
        WHERE ${condicaoRegrasWeb()}`, { e: n(empresaId) });
}

/** Devolve as regras ao desktop: ATIVO = SAXWEB_ATIVO e SAXWEB_ATIVO = NULL. */
async function devolverRegras(empresaId) {
    await executar(`UPDATE ${PRI()}.parametros_cobranca_automatica p JOIN ${PRI()}.configuracao_carta_cobranca c ON c.ID = p.CARTA_COBRANCA_ID
        SET p.ATIVO = IFNULL(p.SAXWEB_ATIVO, p.ATIVO), p.SAXWEB_ATIVO = NULL
        WHERE c.FILIAL = :e AND p.SAXWEB_ATIVO IS NOT NULL`, { e: n(empresaId) });
}

/** Liga/desliga a cobrança automática da empresa no SAX Web (e o horário). */
async function gravarConfiguracao(empresaId, { ligada, hora_inicio, hora_fim }, usuarioId) {
    const hi = /^\d{2}:\d{2}$/.test(t(hora_inicio)) ? `${hora_inicio}:00` : '09:00:00';
    const hf = /^\d{2}:\d{2}$/.test(t(hora_fim)) ? `${hora_fim}:00` : '18:00:00';
    await executar(`INSERT INTO ${PRI()}.xkeychat_configuracao (EMPRESA_ID, COBRANCA_AUTOMATICA, HORA_INICIO, HORA_FIM, USUARIO_ID, DATA_ALTERACAO)
        VALUES (:e, :l, :hi, :hf, :u, :a) ON DUPLICATE KEY UPDATE COBRANCA_AUTOMATICA = VALUES(COBRANCA_AUTOMATICA), HORA_INICIO = VALUES(HORA_INICIO),
        HORA_FIM = VALUES(HORA_FIM), USUARIO_ID = VALUES(USUARIO_ID), DATA_ALTERACAO = VALUES(DATA_ALTERACAO)`,
    { e: n(empresaId), l: ligada ? 'S' : 'N', hi, hf, u: n(usuarioId) || null, a: agora() });
    if (ligada) await assumirRegras(empresaId); else await devolverRegras(empresaId);
}

/** Grava uma regra (nova ou existente). Com a cobrança na web, "ativo" vai para SAXWEB_ATIVO e ATIVO fica 'N'. */
async function gravarRegra(empresaId, r, id = null) {
    const conf = await configuracao(empresaId);
    const [c] = await consultar(`SELECT ID, FORMATO, TRIM(DESCRICAO) DESCRICAO, ${await carta.sqlAtivo()} ATIVO FROM ${PRI()}.configuracao_carta_cobranca WHERE ID = :c AND FILIAL = :e`, { c: n(r.carta), e: n(empresaId) });
    const erros = [];
    if (!c) erros.push('Modelo de carta: escolha um modelo da empresa.');
    else if (c.ATIVO === 'N') {
        // Modelo inativo não é escolhido de novo; a regra que já o usa continua valendo (pode ser alterada sem trocá-lo)
        const [atual] = n(id) ? await consultar(`SELECT CARTA_COBRANCA_ID carta FROM ${PRI()}.parametros_cobranca_automatica WHERE ID = :id`, { id: n(id) }) : [];
        if (!atual || n(atual.carta) !== n(c.ID)) erros.push(`Modelo de carta: o modelo "${c.DESCRICAO}" está inativo. Escolha um modelo ativo (ou reative-o em Financeiro > Modelos de carta de cobrança).`);
    }
    if (!['ANTES', 'DEPOIS', 'VENCIMENTO'].includes(r.condicao)) erros.push('Quando: escolha antes, depois ou no vencimento.');
    if (!['VENCIMENTO', 'CADASTRO'].includes(r.parametro || 'VENCIMENTO')) erros.push('Contar a partir de: vencimento ou cadastro.');
    if (r.condicao !== 'VENCIMENTO' && !(n(r.dias) >= 0 && n(r.dias) <= 365)) erros.push('Dias: de 0 a 365.');
    if (r.todos_tipos === 'N' && !(Array.isArray(r.tipos) && r.tipos.length)) erros.push('Tipos de recebimento: escolha ao menos um.');
    if (erros.length) return { erros };
    const ativo = r.ativo === 'S' ? 'S' : 'N';
    const ehWhats = c && carta.FORMATOS_WHATSAPP.includes(c.FORMATO) && (r.todos_tipos || 'S') !== 'C';
    const naWeb = conf.ligada && ehWhats;
    const campos = {
        QUANTIDADE_DIAS: r.condicao === 'VENCIMENTO' ? 0 : n(r.dias), CONDICAO: r.condicao, CARTA_COBRANCA_ID: n(r.carta), ATIVO: naWeb ? 'N' : ativo, SAXWEB_ATIVO: naWeb ? ativo : null,
        ANEXAR_BOLETO: r.anexar_boleto === 'S' ? 'S' : 'N', TODOS_TIPOS_RECEBIMENTO: ['S', 'N', 'C'].includes(r.todos_tipos) ? r.todos_tipos : 'S', PARAMETRO: r.parametro || 'VENCIMENTO',
        AGRUPA_TITULOS: r.agrupa === 'S' ? 'S' : 'N', ENVIO_EM_DIAS: r.dias_uteis === 'S' ? 'UTEIS' : 'NORMAIS', ENVIO_RETROATIVO: r.retroativo === 'S' ? 'S' : 'N',
        API_ENVIO_WHATSAPP: 'HELENA', USUARIO_HELENA_ID: t(r.atendente), USUARIO_HELENA_DESCRICAO: t(r.atendente_nome), EQUIPE_HELENA_ID: t(r.equipe), EQUIPE_HELENA_DESCRICAO: t(r.equipe_nome),
        CHATBOT_HELENA_ID: t(r.robo), CHATBOT_HELENA_DESCRICAO: t(r.robo_nome),
    };
    // Finalizar o atendimento: só sem robô (com robô grava N); sem a coluna na base, a regra é gravada sem ela
    if (await temColunaFinalizar()) campos.FINALIZAR_ATENDIMENTO = r.finalizar_atendimento === 'S' && !t(r.robo) ? 'S' : 'N';
    let regraId = n(id);
    if (regraId) {
        const [existe] = await consultar(`SELECT p.ID FROM ${PRI()}.parametros_cobranca_automatica p JOIN ${PRI()}.configuracao_carta_cobranca c ON c.ID = p.CARTA_COBRANCA_ID WHERE p.ID = :id AND c.FILIAL = :e`, { id: regraId, e: n(empresaId) });
        if (!existe) return { naoEncontrada: true };
        await executar(`UPDATE ${PRI()}.parametros_cobranca_automatica SET ${Object.keys(campos).map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { ...campos, id: regraId });
    } else {
        const [novo] = await executar(`INSERT INTO ${PRI()}.parametros_cobranca_automatica (${Object.keys(campos).join(', ')}) VALUES (${Object.keys(campos).map((k) => `:${k}`).join(', ')})`, campos);
        regraId = n(novo);
    }
    await executar(`DELETE FROM ${PRI()}.parametros_cobranca_automatica_tipo_recebimento WHERE PARAMETROS_COBRANCA_AUTOMATICA_ID = :id`, { id: regraId });
    if (campos.TODOS_TIPOS_RECEBIMENTO === 'N') {
        for (const tipo of [...new Set(r.tipos.map(n).filter(Boolean))]) {
            await executar(`INSERT INTO ${PRI()}.parametros_cobranca_automatica_tipo_recebimento (PARAMETROS_COBRANCA_AUTOMATICA_ID, TIPO_RECEBIMENTO_ID) VALUES (:id, :tipo)`, { id: regraId, tipo });
        }
    }
    return { id: regraId };
}

async function excluirRegra(empresaId, id) {
    const [existe] = await consultar(`SELECT p.ID FROM ${PRI()}.parametros_cobranca_automatica p JOIN ${PRI()}.configuracao_carta_cobranca c ON c.ID = p.CARTA_COBRANCA_ID WHERE p.ID = :id AND c.FILIAL = :e`, { id: n(id), e: n(empresaId) });
    if (!existe) return false;
    await executar(`DELETE FROM ${PRI()}.parametros_cobranca_automatica WHERE ID = :id`, { id: n(id) });
    return true;
}

// ------------------------------------------------------------------------------------------- execução

/** Datas da regra hoje: { inicio, fim } ou null (dia não útil numa regra de dias úteis). Como o desktop. */
function periodoDaRegra(r, dia = hoje()) {
    const dias = r.PARAMETRO === 'CADASTRO' ? -n(r.QUANTIDADE_DIAS) : (r.CONDICAO === 'ANTES' ? n(r.QUANTIDADE_DIAS) : (r.CONDICAO === 'VENCIMENTO' ? 0 : -n(r.QUANTIDADE_DIAS)));
    const alvo = somarDias(dia, dias);
    if (r.ENVIO_EM_DIAS !== 'UTEIS') return { inicio: alvo, fim: alvo };
    if (!diasUteis.ehDiaUtil(dia)) return null;
    if (r.ENVIO_RETROATIVO !== 'S') return { inicio: alvo, fim: alvo };
    // Dias não úteis logo antes de hoje: o envio de hoje cobre também os que caíram neles
    let voltar = 0;
    let d = somarDias(dia, -1);
    while (!diasUteis.ehDiaUtil(d) && voltar < 10) { voltar += 1; d = somarDias(d, -1); }
    return { inicio: somarDias(alvo, -voltar), fim: alvo };
}

async function titulosDaRegra(r, empresaId, periodo) {
    const repl = { e: n(empresaId), ini: periodo.inicio, fim: periodo.fim, hoje: hoje(), desc: descricaoRegra(r), regra: n(r.ID) };
    const vazia = (c) => `(r.${c} IS NULL OR r.${c} <= '1899-12-30')`;
    const porData = r.PARAMETRO === 'CADASTRO'
        ? "r.DATA_LANCAMENTO BETWEEN :ini AND :fim AND (r.EM_REMESSA = 'S' OR r.DATA_REGISTRO_BOLETO_API IS NOT NULL)"
        : "r.VENCIMENTO BETWEEN :ini AND :fim AND IFNULL(r.PROMESSADEPAGAMENTO, '1899-12-30') <= :hoje";
    const porTipo = r.TODOS_TIPOS_RECEBIMENTO === 'N'
        ? `AND r.TIPO_RECEBIMENTO IN (SELECT TIPO_RECEBIMENTO_ID FROM ${PRI()}.parametros_cobranca_automatica_tipo_recebimento WHERE PARAMETROS_COBRANCA_AUTOMATICA_ID = :regra)` : '';
    const linhas = await consultar(`SELECT r.CODIGO c FROM ${FIN()}.ct_receb r
        WHERE r.FILIAL = :e AND IFNULL(r.VALOR_PAGO, 0) <= 0 AND (IFNULL(r.DESCONTO, 0) = 0 OR r.VALOR > r.DESCONTO)
          AND ${vazia('INADIMPLENCIA')} AND ${vazia('CAUCAO')} AND ${vazia('CARTORIO')} AND IFNULL(r.AGRUP_DESTINO, 0) = 0
          AND ${porData} ${porTipo}
          AND r.CODIGO NOT IN (SELECT CONTA_RECEBER_ID FROM ${FIN()}.cobranca_conta_receber WHERE DATA_CADASTRO >= :hoje AND DESCRICAO_PARAMETRO_COBRANCA = :desc)
        ORDER BY r.CLIENTE, r.VENCIMENTO, r.CODIGO LIMIT 5000`, repl);
    return linhas.map((l) => n(l.c));
}

/**
 * Executa a cobrança automática de uma empresa. manual: ignora o horário e o "uma vez por dia" (botão "Executar agora").
 * Devolve { regras, enfileirados, bloqueados, recusados, mensagem } ou { ocupado } / { ignorado }.
 */
async function executarEmpresa(empresaId, { manual = false, usuarioId = null } = {}) {
    const conf = await configuracao(empresaId);
    if (!conf.ligada) return { ignorado: 'cobrança automática desligada no MaestriaTech' };
    if (!(await xkeychat.ativo(empresaId))) return { ignorado: 'MaestriaTech Chat inativo para a empresa' };
    const agoraHm = agora().slice(11, 16);
    if (!manual) {
        if (conf.ultima_cobranca === hoje()) return { ignorado: 'já executada hoje' };
        if (agoraHm < conf.hora_inicio || agoraHm > conf.hora_fim) return { ignorado: 'fora do horário' };
    }
    const nomeTrava = `cobranca_${n(empresaId)}`;
    const dono = await fila.travar(nomeTrava, 1800);
    if (!dono) return { ocupado: true };
    const resumo = { regras: 0, enfileirados: 0, bloqueados: 0, recusados: 0, motivos: [] };
    try {
        await assumirRegras(empresaId);
        const lista = await consultar(`SELECT p.* FROM ${PRI()}.parametros_cobranca_automatica p JOIN ${PRI()}.configuracao_carta_cobranca c ON c.ID = p.CARTA_COBRANCA_ID
            WHERE ${condicaoRegrasWeb()} AND p.SAXWEB_ATIVO = 'S' ORDER BY p.ID`, { e: n(empresaId) });
        const cobranca = require('../../controllers/financeiro/cobranca');
        for (const r of lista) {
            const periodo = periodoDaRegra(r);
            if (!periodo) continue;
            resumo.regras += 1;
            const modelo = await carta.modelo(r.CARTA_COBRANCA_ID);
            if (!modelo) { resumo.motivos.push(`Regra ${r.ID}: modelo de carta não encontrado.`); continue; }
            const codigos = await titulosDaRegra(r, empresaId, periodo);
            if (!codigos.length) continue;
            const titulos = await cobranca.titulosPorCodigo(codigos);
            const apoio = await dados.apoio(titulos);
            const grupos = [];
            if (r.AGRUPA_TITULOS === 'S') {
                const porCliente = new Map();
                titulos.forEach((x) => { if (!porCliente.has(n(x.cliente))) porCliente.set(n(x.cliente), []); porCliente.get(n(x.cliente)).push(x); });
                grupos.push(...porCliente.values());
            } else titulos.forEach((x) => grupos.push([x]));
            const [{ prox }] = await consultar(`SELECT IFNULL(MAX(ENVIO_ID), 0) + 1 prox FROM ${FIN()}.cobranca_conta_receber`);
            const opcoesRegra = { atendente_padrao: t(r.USUARIO_HELENA_ID), equipe: t(r.EQUIPE_HELENA_ID), robo: t(r.CHATBOT_HELENA_ID) };
            if (finalizaAtendimento(r)) opcoesRegra.finalizar_atendimento = true;
            for (const grupo of grupos) {
                const { item, motivo } = await itemDaCobranca({ titulos: grupo, modelo, anexarBoleto: r.ANEXAR_BOLETO === 'S', origem: 'cobranca_automatica', apoio, opcoes: opcoesRegra, regraId: r.ID });
                const momento = agora();
                // Registros do desktop (o que o serviço do desktop grava): cobranca_conta_receber e ct_receb_envios, por título
                const registros = [];
                for (const x of grupo) {
                    const [idCob] = await executar(`INSERT INTO ${FIN()}.cobranca_conta_receber (CONTA_RECEBER_ID, ENVIO_ID, MENSAGEM, DATA_ENVIADO, DATA_CADASTRO, CARTA_COBRANCA_ID, DESCRICAO_PARAMETRO_COBRANCA)
                        VALUES (:c, :envio, :m, NULL, :momento, :carta, :desc)`, { c: n(x.codigo), envio: n(prox), m: motivo ? `XKEYCHAT: ${motivo}` : null, momento, carta: n(r.CARTA_COBRANCA_ID), desc: descricaoRegra(r) });
                    let idEnv = null;
                    if (!motivo) {
                        [idEnv] = await executar(`INSERT INTO ${FIN()}.ct_receb_envios (CT_RECEB_ID, CARTA_COBRANCA_ID, DATA_ENVIO, HORA_ENVIO, TIPO, CONTATO, STATUS, data_cadastro, hora_cadastro)
                            VALUES (:c, :carta, :d, :h, 'WHATSAPP', :contato, 'AGUARDANDO', :d, :h)`, { c: n(x.codigo), carta: n(r.CARTA_COBRANCA_ID), d: momento.slice(0, 10), h: momento.slice(11), contato: xkeychat.telefone(item.telefone) || t(item.telefone) || '0' });
                    }
                    registros.push({ cobranca_conta_receber: n(idCob), ct_receb_envios: n(idEnv) });
                }
                if (motivo) { resumo.recusados += 1; resumo.motivos.push(`Título ${n(grupo[0].codigo)}: ${motivo}`); continue; }
                // O envio marca o primeiro título; os demais do grupo são marcados pela mesma fila (registros extras)
                item.opcoes.registros = registros[0];
                item.opcoes.registros_grupo = registros.slice(1);
                const [res] = await fila.enfileirar([item], { usuarioId });
                if (res.situacao === 'PENDENTE') resumo.enfileirados += 1;
                else {
                    if (res.situacao === 'BLOQUEADO') resumo.bloqueados += 1; else resumo.recusados += 1;
                    for (const reg of registros) {
                        await executar(`UPDATE ${FIN()}.cobranca_conta_receber SET MENSAGEM = :m WHERE ID = :id`, { id: reg.cobranca_conta_receber, m: `XKEYCHAT: ${res.motivo}` });
                        if (reg.ct_receb_envios) await executar(`DELETE FROM ${FIN()}.ct_receb_envios WHERE ID = :id AND STATUS = 'AGUARDANDO'`, { id: reg.ct_receb_envios });
                    }
                    resumo.motivos.push(`Título ${n(grupo[0].codigo)}: ${res.motivo}`);
                }
            }
        }
        const mensagem = `${resumo.regras} regra(s), ${resumo.enfileirados} mensagem(ns) na fila, ${resumo.bloqueados} bloqueada(s) pelo cliente, ${resumo.recusados} sem envio.`;
        await executar(`UPDATE ${PRI()}.xkeychat_configuracao SET ULTIMA_COBRANCA = :d, ULTIMA_EXECUCAO = :a, ULTIMA_MENSAGEM = :m WHERE EMPRESA_ID = :e`,
            { d: hoje(), a: agora(), m: `${mensagem}${resumo.motivos.length ? `\n${resumo.motivos.slice(0, 50).join('\n')}` : ''}`.slice(0, 60000), e: n(empresaId) });
        if (resumo.enfileirados) fila.processarAgora();
        return { ...resumo, mensagem };
    } finally {
        await fila.liberar(nomeTrava, dono);
    }
}

/** Rotina agendada: todas as empresas da base com a cobrança automática ligada no SAX Web. */
async function executarTodas() {
    const empresas = await consultar(`SELECT EMPRESA_ID e FROM ${PRI()}.xkeychat_configuracao WHERE COBRANCA_AUTOMATICA = 'S'`).catch(() => []);
    const saida = [];
    for (const { e } of empresas) {
        try { saida.push({ empresa: n(e), ...(await executarEmpresa(e)) }); } catch (erro) { console.error(`[MaestriaTech Chat] cobrança automática da empresa ${e}:`, erro.message); }
    }
    return saida;
}

module.exports = {
    itemDaCobranca, configuracao, regras, gravarConfiguracao, gravarRegra, excluirRegra, executarEmpresa, executarTodas, assumirRegras, devolverRegras,
    descricaoRegra, periodoDaRegra, finalizaAtendimento,
};
