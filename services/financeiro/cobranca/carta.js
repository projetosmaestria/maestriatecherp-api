const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../../databases/sq_financeiro');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Carta de cobrança (desktop: configuracao_carta_cobranca, ImprimeDuplicatas.Gerar_Carta e
 * FuncoesFinanceiro.getTextoCartaCobranca). O modelo é gravado com " trocado por ¤ e \ por ¥, em latin1, e usa
 * marcadores »XX[nn] (o desktop completa com espaços até nn; [000] = o valor como está). Os dois motores do desktop
 * ficam num só:
 *   »E0..E8 empresa (»E4 = endereço, número - complemento), »C1..C9/»D0 cliente (endereço principal, como o desktop),
 *   »X2 data de hoje por extenso, »N0 documento, »G1 parcela, »G2 valor, »G3 vencimento, »F1 nota fiscal,
 *   »G0 link de pagamento, »G4 Pix copia e cola;
 *   »»[LOOPVENCIDAS]: a linha seguinte se repete para cada título vencido do cliente (»N1, »G4 parcela, »G5, »G6);
 *   »»[LOOPAVENCER]: idem para os títulos a vencer (»N2, »G7, »G8, »G9). No desktop o laço "a vencer" lia a consulta
 *   errada; aqui ele traz os títulos a vencer.
 * Formatos WHATSAPP_OFICIAL e WHATSAPP_MODELO_MENSAGEM (modelos aprovados do XKEYchat): o texto é o do modelo no XKEYchat;
 * cada variável do modelo (WHATSAPP_OFICIAL_VARIAVEIS, JSON [{ id, value }]) recebe o valor com os mesmos marcadores »XX
 * (parametrosDoModelo). Anexo: WHATSAPP_OFICIAL_ANEXO = DOCUMENTO_BOLETO manda o boleto junto com o modelo.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();

const FORMATOS = {
	EMAIL_HTML: 'E-mail (HTML)', WHATSAPP_TEXT: 'WhatsApp (texto)', WHATSAPP_OFICIAL: 'WhatsApp oficial (MaestriaTech Chat)', WHATSAPP_MODELO_MENSAGEM: 'WhatsApp modelo de mensagem (MaestriaTech Chat)',
};
const FORMATOS_WEB = ['EMAIL_HTML', 'WHATSAPP_TEXT', 'WHATSAPP_OFICIAL', 'WHATSAPP_MODELO_MENSAGEM'];
const FORMATOS_MODELO = ['WHATSAPP_OFICIAL', 'WHATSAPP_MODELO_MENSAGEM'];
const FORMATOS_WHATSAPP = ['WHATSAPP_TEXT', ...FORMATOS_MODELO];
const MESES = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];

const dataIso = (d) => {
	if (!d) return '';
	const s = d instanceof Date ? (isNaN(d) ? '' : d.toISOString().slice(0, 10)) : String(d).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' ? s : '';
};
const dataBr = (d) => (dataIso(d) ? dataIso(d).split('-').reverse().join('/') : '');
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function hojeExtenso() {
	const [a, m, d] = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).split('-');
	return `${d} DE ${MESES[Number(m) - 1]} DE ${a}`;
}

/** Texto do modelo como o desktop grava (latin1, ¤ = aspas, ¥ = barra invertida). */
function decodificar(valor) {
	if (valor === null || valor === undefined) return '';
	const texto = Buffer.isBuffer(valor) ? valor.toString('latin1') : String(valor);
	return texto.split('¤').join('"').split('¥').join(String.fromCharCode(92));
}

/*
 * Coluna ATIVO do modelo (script_carta_cobranca_ajustes.sql). Base que ainda não rodou o script: todo modelo é ativo.
 * Conferida uma vez por prefixo (uma instalação atende várias empresas).
 */
const temAtivoCache = new Map();
async function temColunaAtivo() {
	const prefixo = P();
	if (!temAtivoCache.has(prefixo)) {
		const [l] = await consultar(`SELECT COUNT(*) q FROM information_schema.COLUMNS
			WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'configuracao_carta_cobranca' AND COLUMN_NAME = 'ATIVO'`, { banco: PRI() }).catch(() => [{ q: 0 }]);
		temAtivoCache.set(prefixo, n(l && l.q) > 0);
	}
	return temAtivoCache.get(prefixo);
}
/** Expressão SQL da situação do modelo ('S'/'N'), com o apelido da tabela (ex.: 'm.'). */
const sqlAtivo = async (apelido = '') => ((await temColunaAtivo()) ? `IFNULL(${apelido}ATIVO, 'S')` : "'S'");

/**
 * Modelos de carta da empresa (sem o texto). Os inativos não aparecem para escolha (envio manual); a tela de regras
 * da cobrança automática pede todos ({ inativos: true }) para mostrar o modelo inativo que a regra já usa.
 */
async function modelos(filial, { inativos = false } = {}) {
	const ativo = await sqlAtivo();
	const linhas = await consultar(`SELECT ID id, FILIAL filial, FORMATO formato, TRIM(DESCRICAO) descricao, LENGTH(CONFIGURACAO) tamanho,
		TRIM(CONVERT(WHATSAPP_OFICIAL_TEMPLATE_ID USING utf8)) template, WHATSAPP_OFICIAL_ANEXO anexo, ${ativo} ativo
		FROM ${PRI()}.configuracao_carta_cobranca WHERE FILIAL = :filial ${inativos ? '' : `AND ${ativo} = 'S'`} ORDER BY ID`, { filial });
	return linhas.map((m) => {
		const ehModelo = FORMATOS_MODELO.includes(m.formato);
		const vazio = ehModelo ? !t(m.template) : !n(m.tamanho);
		return {
			id: n(m.id), filial: n(m.filial), formato: m.formato, formato_nome: FORMATOS[m.formato] || m.formato, descricao: m.descricao,
			vazio, disponivel_web: FORMATOS_WEB.includes(m.formato) && !vazio, whatsapp: FORMATOS_WHATSAPP.includes(m.formato),
			modelo_aprovado: ehModelo, anexo_boleto: ehModelo && m.anexo === 'DOCUMENTO_BOLETO', ativo: m.ativo !== 'N',
		};
	});
}

async function modelo(id) {
	const [m] = await consultar(`SELECT ID id, FILIAL filial, FORMATO formato, TRIM(DESCRICAO) descricao, CONFIGURACAO configuracao, ${await sqlAtivo()} ativo,
		TRIM(CONVERT(WHATSAPP_OFICIAL_NOME USING utf8)) template_nome, TRIM(CONVERT(WHATSAPP_OFICIAL_TEMPLATE_ID USING utf8)) template_id,
		CONVERT(WHATSAPP_OFICIAL_VARIAVEIS USING utf8) variaveis, WHATSAPP_OFICIAL_ANEXO anexo, TRIM(CONVERT(WHATSAPP_OFICIAL_CHANNEL_ID USING utf8)) canal_id
		FROM ${PRI()}.configuracao_carta_cobranca WHERE ID = :id`, { id: n(id) });
	if (!m) return null;
	let variaveis = [];
	try { variaveis = JSON.parse(m.variaveis || '[]'); } catch (e) { variaveis = []; }
	if (!Array.isArray(variaveis)) variaveis = [];
	const ehModelo = FORMATOS_MODELO.includes(m.formato);
	return {
		id: n(m.id), filial: n(m.filial), formato: m.formato, formato_nome: FORMATOS[m.formato] || m.formato, descricao: m.descricao,
		// Nos modelos aprovados o "texto" é o nome do modelo (as telas conferem se o modelo está preenchido)
		texto: ehModelo ? t(m.template_id) && (t(m.template_nome) || t(m.template_id)) : decodificar(m.configuracao),
		modelo_aprovado: ehModelo, template_id: t(m.template_id), template_nome: t(m.template_nome), canal_id: t(m.canal_id),
		variaveis: variaveis.map((v) => ({ id: t(v && v.id), valor: String((v && (v.value ?? v.valor)) ?? '') })).filter((v) => v.id),
		anexo_boleto: ehModelo && m.anexo === 'DOCUMENTO_BOLETO', ativo: m.ativo !== 'N',
	};
}

/** Completa com espaços até o tamanho (E = à esquerda, D = à direita), como Espacos() do desktop. */
function espacos(valor, tamanho, alinhamento) {
	const s = String(valor ?? '');
	if (s.length >= tamanho) return s.slice(0, tamanho);
	return alinhamento === 'D' ? s.padStart(tamanho, ' ') : s.padEnd(tamanho, ' ');
}

/**
 * Troca os marcadores »XX de um texto. valores: { 'E1': [valor, alinhamento] }.
 * »XX[nn] com nn > 0: completa/corta em nn (mínimo 8, como o desktop); »XX[0..] ou »XX sozinho: o valor como está.
 */
function substituir(texto, valores, escapar = (v) => v) {
	return String(texto).replace(/»([A-Z]\d)(\[(\d{1,3})\])?/g, (inteiro, codigo, _c, tamanho) => {
		if (!Object.prototype.hasOwnProperty.call(valores, codigo)) return inteiro;
		const [valor, alinhamento] = valores[codigo];
		const nn = Number(tamanho) || 0;
		if (!nn) return escapar(String(valor ?? ''));
		return escapar(espacos(valor, nn, alinhamento).slice(0, Math.max(nn, 8)));
	});
}

/** Dados que a carta de um título usa: empresa, cliente, nota, Pix, link e os títulos vencidos/a vencer do cliente. */
async function contexto(titulo, { lacos = false } = {}) {
	const [[empresa], [cliente], [nota], [pix], [link]] = await Promise.all([
		consultar(`SELECT TRIM(RAZAO_SOCIAL) razao_social, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero,
			TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: n(titulo.filial) }),
		consultar(`SELECT TRIM(NOME) nome, TRIM(CPF) cpf, TRIM(RG) rg, TRIM(ENDERECO) endereco, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado,
			TRIM(CEP) cep, TRIM(TELEFONE_COM) telefone_com, TRIM(EMAIL) email FROM ${PUB()}.cad_clie WHERE CODIGO = :c`, { c: n(titulo.cliente) }),
		n(titulo.chave_mvto) ? consultar(`SELECT nf.NUMERO_NF numero, TRIM(s.NOME) serie FROM ${PRI()}.cad_nf nf LEFT JOIN ${PRI()}.series s ON s.CODIGO = nf.SERIE
			WHERE nf.CODIGO = :c`, { c: n(titulo.chave_mvto) }) : [[]],
		consultar(`SELECT EMV emv FROM ${FIN()}.conta_receber_pix WHERE CONTA_RECEBER_ID = :c AND IFNULL(EMV, '') <> '' ORDER BY ID DESC LIMIT 1`, { c: n(titulo.codigo) }).catch(() => []),
		consultar(`SELECT URL url FROM ${FIN()}.ct_receb_linkpagamento WHERE CT_RECEB_ID = :c ORDER BY (STATUS = 'WAITING') DESC, ID DESC LIMIT 1`, { c: n(titulo.codigo) }).catch(() => []),
	]);
	let vencidos = [];
	let aVencer = [];
	if (lacos) {
		const pendente = `IFNULL(r.VALOR_PAGO, 0) <= 0 AND (r.DATA_PGTO IS NULL OR r.DATA_PGTO <= '1900-01-01') AND IFNULL(r.AGRUP_DESTINO, 0) = 0
			AND (r.INADIMPLENCIA IS NULL OR r.INADIMPLENCIA <= '1900-01-01')`;
		const base = `SELECT r.DOCUMENTO documento, r.PARCELA parcela, r.VALOR valor, r.VENCIMENTO vencimento FROM ${FIN()}.ct_receb r
			WHERE r.CLIENTE = :cliente AND r.FILIAL = :filial AND ${pendente}`;
		[vencidos, aVencer] = await Promise.all([
			consultar(`${base} AND r.VENCIMENTO < CURDATE() AND r.VENCIMENTO > '1900-01-01' ORDER BY r.VENCIMENTO, r.CODIGO`, { cliente: n(titulo.cliente), filial: n(titulo.filial) }),
			consultar(`${base} AND r.VENCIMENTO > CURDATE() ORDER BY r.VENCIMENTO, r.CODIGO`, { cliente: n(titulo.cliente), filial: n(titulo.filial) }),
		]);
	}
	return { empresa: empresa || {}, cliente: cliente || {}, nota: nota || null, pix: pix ? t(pix.emv) : '', link: link ? t(link.url) : '', vencidos, aVencer };
}

const juntar = (partes, sep) => partes.map(t).filter(Boolean).join(sep);

/** Valores dos marcadores do título (e da empresa e do cliente). */
function valoresDoTitulo(titulo, ctx) {
	const e = ctx.empresa;
	const c = ctx.cliente;
	const enderecoEmpresa = [t(e.endereco), t(e.numero) ? `, ${t(e.numero)}` : '', t(e.complemento) ? ` - ${t(e.complemento)}` : ''].join('');
	const nota = ctx.nota && ctx.nota.numero !== undefined
		? `${ctx.nota.serie ? `${ctx.nota.serie} - ` : ''}${/^\d+$/.test(String(ctx.nota.numero)) ? String(ctx.nota.numero).padStart(9, '0') : t(ctx.nota.numero)}` : ' ';
	return {
		E0: ['123456', 'D'], E1: [e.razao_social, 'E'], E2: [e.cnpj, 'E'], E3: [e.inscricao, 'E'], E4: [enderecoEmpresa, 'E'],
		E5: [e.bairro, 'E'], E6: [e.cidade, 'E'], E7: [e.estado, 'E'], E8: [e.cep, 'E'],
		C1: [c.nome, 'E'], C2: [c.cpf, 'E'], C3: [c.rg, 'E'], C4: [c.endereco, 'E'], C5: [c.bairro, 'E'], C6: [c.cidade, 'E'], C7: [c.estado, 'E'],
		C8: [c.cep, 'E'], C9: [c.telefone_com, 'E'], D0: [c.email, 'E'],
		X2: [hojeExtenso(), 'E'],
		// Rótulo + valor, como o desktop (sem os espaços de alinhamento, que só desalinham no e-mail e no WhatsApp)
		N0: [`Documento: ${t(titulo.documento)}`, 'D'],
		G1: [`Parcela: ${n(titulo.parcela)}`, 'D'],
		G2: [`Valor: ${moeda(titulo.valor)}`, 'D'],
		G3: [`Vencimento: ${dataBr(titulo.vencimento)}`, 'E'],
		G4: [ctx.pix, 'E'],
		G0: [ctx.link, 'E'],
		F1: [nota, 'D'],
	};
}

const valoresVencido = (r) => ({ N1: [`Documento: ${t(r.documento)}`, 'D'], G4: [`Parcela: ${n(r.parcela)}`, 'D'], G5: [`Valor: ${moeda(r.valor)}`, 'D'], G6: [`Vencimento: ${dataBr(r.vencimento)}`, 'E'] });
const valoresAVencer = (r) => ({ N2: [`Documento: ${t(r.documento)}`, 'D'], G7: [`Parcela: ${n(r.parcela)}`, 'D'], G8: [`Valor: ${moeda(r.valor)}`, 'D'], G9: [`Vencimento: ${dataBr(r.vencimento)}`, 'E'] });

const usaLacos = (texto) => /»»\[LOOP(VENCIDAS|AVENCER)\]/.test(texto);

const escaparHtml = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Monta o texto da carta de um título (html: escapa os valores trocados no modelo HTML). */
function montar(texto, titulo, ctx, { html = false } = {}) {
	const esc = html ? escaparHtml : (v) => v;
	const base = valoresDoTitulo(titulo, ctx);
	const linhas = String(texto).split(/\r?\n/);
	const saida = [];
	let laco = null;
	for (const linha of linhas) {
		if (laco) {
			const lista = laco === 'VENCIDAS' ? ctx.vencidos : ctx.aVencer;
			const valoresLaco = laco === 'VENCIDAS' ? valoresVencido : valoresAVencer;
			// No laço, »G4 é a parcela do título vencido (fora dele, o Pix)
			lista.forEach((r) => saida.push(substituir(substituir(linha, valoresLaco(r), esc), base, esc)));
			laco = null;
			continue;
		}
		const m = linha.match(/»»\[LOOP(VENCIDAS|AVENCER)\]/);
		if (m) { laco = m[1]; continue; }
		saida.push(substituir(linha, base, esc));
	}
	return saida.join('\r\n');
}

/** Texto da carta de um título com o modelo (no formato e-mail, os valores vão escapados para HTML). */
async function cartaDoTitulo(modeloCarta, titulo) {
	const ctx = await contexto(titulo, { lacos: usaLacos(modeloCarta.texto) });
	return montar(modeloCarta.texto, titulo, ctx, { html: modeloCarta.formato === 'EMAIL_HTML' });
}

/** Variáveis do modelo aprovado do XKEYchat com os marcadores trocados pelos dados do título: { id: valor }. */
async function parametrosDoModelo(modeloCarta, titulo) {
	if (!modeloCarta.variaveis || !modeloCarta.variaveis.length) return {};
	const ctx = await contexto(titulo, { lacos: modeloCarta.variaveis.some((v) => usaLacos(v.valor)) });
	const saida = {};
	for (const v of modeloCarta.variaveis) saida[v.id] = montar(v.valor, titulo, ctx).replace(/\r\n/g, '\n').trim();
	return saida;
}

module.exports = { FORMATOS, FORMATOS_WEB, FORMATOS_MODELO, FORMATOS_WHATSAPP, temColunaAtivo, sqlAtivo, limparCacheAtivo: () => temAtivoCache.clear(), modelos, modelo, cartaDoTitulo, parametrosDoModelo, montar, substituir, decodificar, contexto, valoresDoTitulo };
