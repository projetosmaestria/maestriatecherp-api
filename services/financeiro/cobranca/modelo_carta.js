const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const carta = require('./carta');
const filtros = require('../../../controllers/financeiro/modelo_carta_filtros');

/*
 * Financeiro > Modelos de carta de cobrança (SAX desktop: _Shared/forms_cadastro/u_cadastroConfiguracaoCartaCobranca.pas,
 * _Shared/forms_consulta/u_consultaConfiguracaoCartaCobranca.pas e _Shared/entidade/uConfiguracaoCartaCobranca.pas):
 * regras do cadastro, sem HTTP. Tabela ${DB_PREFIX}_principal.configuracao_carta_cobranca (latin1).
 *
 *   - descrição obrigatória (até 100), empresa (FILIAL, chave estrangeira para empresas) e formato
 *     (EMAIL_HTML, WHATSAPP_TEXT, WHATSAPP_OFICIAL, WHATSAPP_MODELO_MENSAGEM — uEnumTipoFormatoCartaCobranca.pas);
 *   - e-mail e WhatsApp texto: o texto vai em CONFIGURACAO (blob) como o desktop grava (latin1, " trocado por ¤ e \ por ¥,
 *     linha 118 do cadastro); por isso o texto só aceita os caracteres que o desktop guarda (sem emojis) e não aceita ¤ e ¥;
 *   - modelos aprovados do XKEYchat (WHATSAPP_OFICIAL e WHATSAPP_MODELO_MENSAGEM): modelo (template) obrigatório, canal do
 *     modelo, variáveis do modelo em JSON [{ id, value }] com os marcadores da carta e o anexo (SEM_ANEXO ou
 *     DOCUMENTO_BOLETO); o texto (CONFIGURACAO) fica como estava, como no desktop (linhas 122-145);
 *   - textos como o usuário digitou; a descrição não repete na mesma empresa (sem diferenciar maiúsculas);
 *   - empresa: só as liberadas ao usuário (Liberação de filial); modelo de empresa não liberada responde 404;
 *   - situação (ATIVO, coluna do SAX Web — script_carta_cobranca_ajustes.sql): o modelo inativo não aparece para escolha
 *     nas regras de cobrança automática nem no envio manual, mas continua valendo onde já é usado; o desktop não conhece
 *     a coluna (mostra todos). Base sem o script: todo modelo é ativo e a situação não é gravada;
 *   - exclusão tudo ou nada: em uso por regra de cobrança automática, integração (BB Pay, Increazy) ou com envios
 *     (cartas enviadas, envios de boleto, fila do XKEYchat) não é excluído (o desktop excluía sem conferir); o caminho é
 *     inativar o modelo ou trocá-lo nas regras.
 * As regras quebradas viram ErroModeloCarta com o tipo do problema.
 */

class ErroModeloCarta extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const P = () => bancoEmpresa.prefixo();
const T = () => `${P()}_principal.configuracao_carta_cobranca`;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements, type) => db_principal.query(sql, { replacements, type });
const n = (v) => Number(v) || 0;
const t = (v) => String(v === undefined || v === null ? '' : v).trim();
const quantos = (q, um, varios) => `${Number(q).toLocaleString('pt-BR')} ${Number(q) === 1 ? um : varios}`;
const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;

const FORMATOS = {
	EMAIL_HTML: 'E-mail (HTML)', WHATSAPP_TEXT: 'WhatsApp (texto)', WHATSAPP_OFICIAL: 'WhatsApp oficial (modelo aprovado)', WHATSAPP_MODELO_MENSAGEM: 'WhatsApp - modelo de mensagem',
};
const ANEXOS = { SEM_ANEXO: 'Sem anexo', DOCUMENTO_BOLETO: 'Boleto bancário (PDF)' };
const TAMANHO = { descricao: 100, texto: 60000, variavel: 500, variaveis: 30 };
// Tipo do canal do XKEYchat aceito em cada formato de modelo (uIntegracaoHelena.getTemplates, linhas 1199-1208)
const TIPOS_CANAL = { WHATSAPP_OFICIAL: ['CLOUDAPI_WHATSAPP'], WHATSAPP_MODELO_MENSAGEM: ['ZAPI_WHATSAPP', 'EVOLUTIONAPI_WHATSAPP'] };

/*
 * Variáveis da carta (listas do cadastro do desktop, u_cadastroConfiguracaoCartaCobranca.dfm linhas 253-370). O desktop
 * insere o marcador com [000] (o valor como está); »»[LOOPVENCIDAS] e »»[LOOPAVENCER] repetem a linha seguinte para cada
 * título vencido / a vencer do cliente.
 */
const VARIAVEIS = [
	{ grupo: 'Cliente', itens: [
		['»C1[000]', 'Nome / razão social'], ['»C2[000]', 'CPF / CNPJ'], ['»C3[000]', 'RG / inscrição estadual'], ['»C4[000]', 'Endereço'],
		['»C5[000]', 'Bairro'], ['»C6[000]', 'Cidade'], ['»C7[000]', 'Estado (UF)'], ['»C8[000]', 'CEP'], ['»C9[000]', 'Telefone'], ['»D0[000]', 'E-mail'],
	] },
	{ grupo: 'Empresa', itens: [
		['»E1[000]', 'Razão social'], ['»E2[000]', 'CNPJ'], ['»E3[000]', 'Inscrição estadual'], ['»E4[000]', 'Endereço (logradouro, número - complemento)'],
		['»E5[000]', 'Bairro'], ['»E6[000]', 'Cidade'], ['»E7[000]', 'Estado (UF)'], ['»E8[000]', 'CEP'],
	] },
	{ grupo: 'Título cobrado', itens: [
		['»X2[000]', 'Data da carta (por extenso)'], ['»N0[000]', 'Número do documento'], ['»G1[000]', 'Parcela'], ['»G2[000]', 'Valor'],
		['»G3[000]', 'Vencimento'], ['»G4[000]', 'Pix copia e cola'], ['»G0[000]', 'Link de pagamento'], ['»F1[000]', 'Nota fiscal (série - número)'],
	] },
	{ grupo: 'Títulos vencidos do cliente', ajuda: 'Escreva o marcador numa linha sozinha: a linha seguinte se repete para cada título vencido do cliente (só no texto da carta).', itens: [
		['»»[LOOPVENCIDAS]', 'Repetir a próxima linha para cada título vencido', true], ['»N1[000]', 'Documento'], ['»G4[000]', 'Parcela (dentro da repetição)'],
		['»G5[000]', 'Valor'], ['»G6[000]', 'Vencimento'],
	] },
	{ grupo: 'Títulos a vencer do cliente', ajuda: 'Escreva o marcador numa linha sozinha: a linha seguinte se repete para cada título a vencer do cliente (só no texto da carta).', itens: [
		['»»[LOOPAVENCER]', 'Repetir a próxima linha para cada título a vencer', true], ['»N2[000]', 'Documento'], ['»G7[000]', 'Parcela'],
		['»G8[000]', 'Valor'], ['»G9[000]', 'Vencimento'],
	] },
].map((g) => ({ ...g, itens: g.itens.map(([codigo, descricao, laco]) => ({ codigo, descricao, laco: !!laco })) }));

// ------------------------------------------------------------------------------------------------- texto

/** Caracteres que o desktop não guarda (fora do latin1) ou que ele usa por dentro (¤ e ¥). */
function caracteresInvalidos(valor) {
	const ruins = [];
	for (const c of String(valor || '')) {
		if (c.codePointAt(0) > 0xFF || c === '¤' || c === '¥') if (!ruins.includes(c)) ruins.push(c);
	}
	return ruins;
}

/** Texto como o desktop grava em CONFIGURACAO: latin1, " → ¤, \ → ¥. */
function codificar(texto) {
	const s = String(texto || '').replace(/\r?\n/g, '\r\n').split('"').join('¤').split(String.fromCharCode(92)).join('¥');
	return Buffer.from(s, 'latin1');
}

/** Texto para coluna latin1 vinda de fora (nome do modelo do XKEYchat): o que não cabe vira "?". */
const latin1 = (v, max = 2000) => Array.from(String(v || '')).map((c) => (c.codePointAt(0) > 0xFF ? '?' : c)).join('').slice(0, max);

function lerVariaveis(valor) {
	let lista = valor;
	if (typeof valor === 'string') { try { lista = JSON.parse(valor || '[]'); } catch (e) { lista = []; } }
	if (!Array.isArray(lista)) return [];
	return lista.map((v) => ({ id: t(v && v.id), valor: String((v && (v.value ?? v.valor)) ?? '') })).filter((v) => v.id);
}

// ---------------------------------------------------------------------------------------------- leitura

const CAMPOS = (ativo) => `m.ID id, m.FILIAL filial, ${ativo} ativo, m.FORMATO formato, TRIM(m.DESCRICAO) descricao, CONVERT(m.CONFIGURACAO USING latin1) texto_bruto,
	TRIM(CONVERT(m.WHATSAPP_OFICIAL_NOME USING utf8)) template_nome, TRIM(CONVERT(m.WHATSAPP_OFICIAL_TEMPLATE_ID USING utf8)) template_id,
	CONVERT(m.WHATSAPP_OFICIAL_VARIAVEIS USING utf8) variaveis, IFNULL(m.WHATSAPP_OFICIAL_ANEXO, 'SEM_ANEXO') anexo,
	TRIM(CONVERT(m.WHATSAPP_OFICIAL_CHANNEL_ID USING utf8)) canal_id,
	COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) empresa_nome,
	${filtros.SQL.REGRAS()} regras`;
const DE = () => `FROM ${T()} m LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = m.FILIAL`;

function formatar(l) {
	const ehModelo = carta.FORMATOS_MODELO.includes(l.formato);
	const texto = carta.decodificar(l.texto_bruto);
	const variaveis = lerVariaveis(l.variaveis);
	const { texto_bruto: _x, ...resto } = l;
	return {
		...resto,
		codigo: helper.verificarCodificarPk(l.id), id: n(l.id), filial: n(l.filial), empresa_nome: t(l.empresa_nome), ativo: l.ativo !== 'N',
		formato_nome: FORMATOS[l.formato] || l.formato || '', modelo_aprovado: ehModelo, whatsapp: carta.FORMATOS_WHATSAPP.includes(l.formato),
		texto: ehModelo ? '' : texto, texto_guardado: ehModelo ? texto : undefined,
		template_id: t(l.template_id), template_nome: t(l.template_nome), canal_id: t(l.canal_id),
		variaveis, anexo: ANEXOS[l.anexo] ? l.anexo : 'SEM_ANEXO', anexo_nome: ANEXOS[l.anexo] || ANEXOS.SEM_ANEXO,
		preenchido: ehModelo ? !!t(l.template_id) : !!t(texto), regras: n(l.regras),
		// Início do texto para a grid (no e-mail, sem as marcas do HTML)
		resumo: ehModelo ? (t(l.template_nome) || t(l.template_id))
			: (l.formato === 'EMAIL_HTML' ? texto.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ') : texto).replace(/\s+/g, ' ').trim().slice(0, 140),
	};
}

async function lerSemFilial(id) {
	const [linha] = await consultar(`SELECT ${CAMPOS(await carta.sqlAtivo('m.'))} ${DE()} WHERE m.ID = :id`, { id: n(id) });
	return linha ? formatar(linha) : null;
}

/** Modelo visível ao usuário (empresa liberada) ou ErroModeloCarta('nao_encontrado'). */
async function ler(req, id) {
	const m = await lerSemFilial(codigoReal(id));
	if (!m || !(await filiais.liberada(req, m.filial))) throw new ErroModeloCarta('nao_encontrado', 'Modelo de carta de cobrança não encontrado (ou de empresa não liberada para você).');
	return m;
}

/** Contagens de uso de cada modelo: { id: { regras, integracoes, cartas, boletos, xkeychat } }. */
async function usos(ids) {
	const lista = [...new Set(ids.map(n).filter(Boolean))];
	const saida = new Map(lista.map((id) => [id, { regras: 0, integracoes: 0, cartas: 0, boletos: 0, xkeychat: 0 }]));
	if (!lista.length) return saida;
	const contar = async (chave, tabela, coluna = 'CARTA_COBRANCA_ID') => {
		const linhas = await consultar(`SELECT ${coluna} id, COUNT(*) q FROM ${tabela} WHERE ${coluna} IN (:lista) GROUP BY ${coluna}`, { lista }).catch(() => []);
		for (const l of linhas) if (saida.has(n(l.id))) saida.get(n(l.id))[chave] += n(l.q);
	};
	const FIN = bancoEmpresa.banco('financeiro');
	await Promise.all([
		contar('regras', `${P()}_principal.parametros_cobranca_automatica`),
		contar('integracoes', `${P()}_principal.integracao_bbpay`),
		contar('integracoes', `${P()}_principal.integracao_increazy`),
		contar('cartas', `${FIN}.cobranca_conta_receber`),
		contar('boletos', `${FIN}.ct_receb_envios`),
		contar('xkeychat', `${P()}_principal.xkeychat_envio`),
	]);
	return saida;
}

function descreverUsos(u) {
	const partes = [];
	if (u.regras) partes.push(quantos(u.regras, 'regra de cobrança automática', 'regras de cobrança automática'));
	if (u.integracoes) partes.push(quantos(u.integracoes, 'integração de pagamento (BB Pay/Increazy)', 'integrações de pagamento (BB Pay/Increazy)'));
	if (u.cartas) partes.push(quantos(u.cartas, 'carta enviada', 'cartas enviadas'));
	if (u.boletos) partes.push(quantos(u.boletos, 'envio de boleto', 'envios de boleto'));
	if (u.xkeychat) partes.push(quantos(u.xkeychat, 'envio no MaestriaTech Chat', 'envios no MaestriaTech Chat'));
	return partes;
}

/** Leitura completa para a tela (com os usos). */
async function detalhar(req, id) {
	const m = await ler(req, id);
	const u = (await usos([m.id])).get(m.id);
	return { ...m, usos: u, usos_texto: descreverUsos(u) };
}

// ---------------------------------------------------------------------------------------------- listagem

function condicaoTexto(texto, repl) {
	const palavras = t(texto).split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const partes = palavras.map((p, i) => {
		repl[`p${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		return `(m.DESCRICAO LIKE :p${i} OR CONVERT(m.WHATSAPP_OFICIAL_NOME USING utf8) LIKE :p${i})`;
	});
	let condicao = `(${partes.join(' AND ')})`;
	if (palavras.length === 1 && /^\d+$/.test(palavras[0])) {
		repl.codigoTexto = codigoReal(palavras[0]);
		condicao = `(${condicao} OR m.ID = :codigoTexto)`;
	}
	return condicao;
}

const ORDENACOES = { codigo: 'm.ID', descricao: 'm.DESCRICAO', formato: 'm.FORMATO', empresa: 'm.FILIAL', regras: 'regras', modelo: 'template_nome', situacao: 'ativo' };
const SITUACOES = { A: 'S', I: 'N' };

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, m.DESCRICAO ASC, m.ID ASC`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, m.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'm.FILIAL ASC, m.DESCRICAO ASC, m.ID ASC';
}

/** Listagem: texto, filial, formato (um ou vários), situação (A/I), filtro avançado, colunas, ordem e página (só empresas liberadas). */
async function listar(req, q) {
	const where = [];
	const repl = {};
	const ativo = await carta.sqlAtivo('m.');
	const texto = condicaoTexto(q.texto, repl);
	if (texto) where.push(texto);
	if (/^\d+$/.test(t(q.filial))) { where.push('m.FILIAL = :filial'); repl.filial = n(q.filial); }
	const formatos = t(q.formato).split(',').map(t).filter((f) => FORMATOS[f]);
	if (formatos.length) { where.push('m.FORMATO IN (:formatos)'); repl.formatos = formatos; }
	if (SITUACOES[t(q.situacao)]) { where.push(`${ativo} = :situacao`); repl.situacao = SITUACOES[t(q.situacao)]; }
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_principal.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroModeloCarta('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const condicao = `WHERE 1 = 1 ${where.length ? `AND ${where.join(' AND ')}` : ''}${await filiais.condicao(req, 'm.FILIAL')}`;
	const [{ total }] = await consultar(`SELECT COUNT(*) total ${DE()} ${condicao}`, repl);
	if (String(q.somente_total) === '1') return { total: n(total) };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const selectExtras = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS(ativo)}${selectExtras} ${DE()} ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { total: n(total), data: linhas.map(formatar) };
}

// ---------------------------------------------------------------------------------------------- gravação

/** Lê e confere o que veio da tela (lança ErroModeloCarta('invalido') com a lista de todos os problemas). */
async function validar(req, corpo = {}, atual = null) {
	const formato = t(corpo.formato);
	const dados = {
		descricao: t(corpo.descricao).replace(/\s+/g, ' '),
		filial: n(corpo.filial),
		formato,
		texto: String(corpo.texto ?? '').replace(/\r\n/g, '\n'),
		template_id: t(corpo.template_id),
		template_nome: t(corpo.template_nome),
		canal_id: t(corpo.canal_id),
		anexo: t(corpo.anexo) || 'SEM_ANEXO',
		variaveis: lerVariaveis(corpo.variaveis),
		// Situação: sem o campo, o modelo novo entra ativo e o alterado fica como estava
		ativo: corpo.ativo === undefined || corpo.ativo === null || corpo.ativo === '' ? (atual ? atual.ativo !== false : true) : ['S', true, 'true', 1, '1'].includes(corpo.ativo),
	};
	const ehModelo = carta.FORMATOS_MODELO.includes(formato);
	const problemas = [];
	if (!dados.descricao) problemas.push('Informe a descrição do modelo.');
	else if (dados.descricao.length > TAMANHO.descricao) problemas.push(`A descrição deve ter até ${TAMANHO.descricao} caracteres.`);
	const ruinsDescricao = caracteresInvalidos(dados.descricao);
	if (ruinsDescricao.length) problemas.push(`A descrição tem caracteres que o MaestriaTech desktop não guarda: ${ruinsDescricao.join(' ')}. Tire-os (emojis e símbolos especiais).`);
	if (!FORMATOS[formato]) problemas.push('Escolha o formato do modelo (e-mail, WhatsApp texto, WhatsApp oficial ou modelo de mensagem).');

	if (!dados.filial) problemas.push('Escolha a empresa do modelo.');
	else {
		const [e] = await consultar(`SELECT FILIAL FROM ${P()}_principal.empresas WHERE FILIAL = :f`, { f: dados.filial });
		if (!e) problemas.push(`A empresa ${dados.filial} não existe.`);
		else if (!(await filiais.liberada(req, dados.filial))) problemas.push(`A empresa ${dados.filial} não está liberada para você (Cadastros > Colaboradores > Liberação de filial).`);
	}

	if (FORMATOS[formato] && !ehModelo) {
		if (!t(dados.texto)) problemas.push(formato === 'EMAIL_HTML' ? 'Escreva o texto (HTML) da carta.' : 'Escreva o texto da mensagem.');
		else if (dados.texto.length > TAMANHO.texto) problemas.push(`O texto deve ter até ${TAMANHO.texto.toLocaleString('pt-BR')} caracteres.`);
		const ruins = caracteresInvalidos(dados.texto);
		if (ruins.length) problemas.push(`O texto tem caracteres que o MaestriaTech desktop não guarda: ${ruins.join(' ')}. Tire-os (emojis e símbolos especiais; ¤ e ¥ são usados pelo sistema).`);
	}
	if (ehModelo) {
		if (!dados.template_id) problemas.push('Escolha o modelo aprovado do MaestriaTech Chat.');
		else if (dados.template_id.length > 100) problemas.push('Código do modelo do MaestriaTech Chat inválido.');
		if (dados.canal_id.length > 100) problemas.push('Código do canal do MaestriaTech Chat inválido.');
		if (!ANEXOS[dados.anexo]) problemas.push('Escolha o anexo: sem anexo ou boleto bancário.');
		if (dados.variaveis.length > TAMANHO.variaveis) problemas.push(`O modelo pode ter até ${TAMANHO.variaveis} variáveis.`);
		const vazias = dados.variaveis.filter((v) => !t(v.valor)).map((v) => v.id);
		if (vazias.length) problemas.push(`Preencha o valor das variáveis do modelo: ${vazias.join(', ')}.`);
		const longas = dados.variaveis.filter((v) => v.valor.length > TAMANHO.variavel).map((v) => v.id);
		if (longas.length) problemas.push(`O valor de cada variável deve ter até ${TAMANHO.variavel} caracteres: ${longas.join(', ')}.`);
		const ruins = caracteresInvalidos(dados.variaveis.map((v) => v.valor).join(''));
		if (ruins.length) problemas.push(`As variáveis têm caracteres que o MaestriaTech desktop não guarda: ${ruins.join(' ')}.`);
	}

	if (!problemas.length) {
		const [repetido] = await consultar(`SELECT ID id FROM ${T()} WHERE FILIAL = :filial AND UPPER(TRIM(DESCRICAO)) = UPPER(:descricao) AND ID <> :id LIMIT 1`,
			{ filial: dados.filial, descricao: dados.descricao, id: atual ? atual.id : 0 });
		if (repetido) problemas.push(`Já existe o modelo "${dados.descricao}" na empresa ${dados.filial} (código ${helper.verificarCodificarPk(repetido.id)}).`);
	}
	// Modelo usado por regra de cobrança automática não muda de empresa: a regra vale para a empresa do modelo
	if (!problemas.length && atual && atual.filial !== dados.filial && atual.regras > 0) {
		problemas.push(`O modelo está em ${quantos(atual.regras, 'regra', 'regras')} de cobrança automática da empresa ${atual.filial}: não pode mudar de empresa. Crie um modelo novo para a empresa ${dados.filial} (Mais ações > Duplicar).`);
	}
	if (problemas.length) throw new ErroModeloCarta('invalido', problemas.join(' '), { erros: problemas });
	return { ...dados, ehModelo };
}

function colunasGravacao(d, atual, temAtivo) {
	const c = { FILIAL: d.filial, DESCRICAO: d.descricao, FORMATO: d.formato };
	if (temAtivo) c.ATIVO = d.ativo ? 'S' : 'N';
	if (!d.ehModelo) c.CONFIGURACAO = codificar(d.texto);
	else {
		c.WHATSAPP_OFICIAL_TEMPLATE_ID = latin1(d.template_id, 100);
		c.WHATSAPP_OFICIAL_NOME = latin1(d.template_nome || d.template_id, 200);
		c.WHATSAPP_OFICIAL_CHANNEL_ID = latin1(d.canal_id, 100) || null;
		c.WHATSAPP_OFICIAL_ANEXO = d.anexo;
		c.WHATSAPP_OFICIAL_VARIAVEIS = JSON.stringify(d.variaveis.map((v) => ({ id: v.id, value: v.valor })));
		if (!atual) c.CONFIGURACAO = null;
	}
	return c;
}

async function incluir(req, corpo) {
	const d = await validar(req, corpo);
	const c = colunasGravacao(d, null, await carta.temColunaAtivo());
	const nomes = Object.keys(c);
	const [id] = await executar(`INSERT INTO ${T()} (${nomes.join(', ')}) VALUES (${nomes.map((k) => `:${k}`).join(', ')})`, c, QueryTypes.INSERT);
	return lerSemFilial(id);
}

/** Devolve { antes, depois } para o log. */
async function alterar(req, id, corpo) {
	const antes = await ler(req, id);
	const d = await validar(req, corpo, antes);
	const c = colunasGravacao(d, antes, await carta.temColunaAtivo());
	await executar(`UPDATE ${T()} SET ${Object.keys(c).map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { ...c, id: antes.id }, QueryTypes.UPDATE);
	return { antes, depois: await lerSemFilial(antes.id) };
}

/**
 * Exclui os modelos informados, tudo ou nada: se algum não existir (ou for de empresa não liberada) ou estiver em uso,
 * nenhum é excluído. Devolve os registros excluídos (para o log).
 */
async function excluir(req, ids) {
	const codigos = [...new Set(String(ids || '').split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroModeloCarta('invalido', 'Informe os modelos a excluir.');
	const registros = [];
	const faltando = [];
	for (const c of codigos) {
		const m = await lerSemFilial(c);
		if (m && (await filiais.liberada(req, m.filial))) registros.push(m); else faltando.push(c);
	}
	if (faltando.length) throw new ErroModeloCarta('nao_encontrado', `Modelo(s) não encontrado(s): ${faltando.join(', ')}. Nada foi excluído.`);
	const u = await usos(registros.map((r) => r.id));
	const bloqueados = registros.map((r) => ({ codigo: r.codigo, nome: r.descricao, usos: descreverUsos(u.get(r.id)) })).filter((b) => b.usos.length);
	if (bloqueados.length) {
		const lista = bloqueados.map((b) => `${b.nome}, cód. ${b.codigo}: ${b.usos.join(', ')}`).join('; ');
		throw new ErroModeloCarta('em_uso', `Nenhum modelo foi excluído. Em uso: ${lista}. Para deixar de usar, inative o modelo (Editar > desligue "Modelo ativo"): ele some da escolha nas regras de cobrança automática e no envio de cobranças, e os envios já feitos continuam com ele. Desmarque os modelos em uso para excluir os demais.`, { bloqueados, sugestao: 'inativar' });
	}
	await executar(`DELETE FROM ${T()} WHERE ID IN (:codigos)`, { codigos }, QueryTypes.DELETE);
	return registros;
}

// ----------------------------------------------------------------------------------------------- prévia

/** Hoje + dias, em AAAA-MM-DD (São Paulo). */
function dia(dias) {
	const d = new Date(Date.now() + dias * 86400000);
	return d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
}

/** Título e cliente fictícios para a prévia; a empresa é a do modelo (quando liberada). */
async function contextoFicticio(req, filial) {
	let empresa = {
		razao_social: 'RAZÃO SOCIAL DA EMPRESA', cnpj: '00.000.000/0000-00', inscricao: '000000000', endereco: 'Rua Exemplo', numero: '100', complemento: '',
		bairro: 'Centro', cidade: 'Cidade', estado: 'UF', cep: '00000-000',
	};
	if (n(filial) && (await filiais.liberada(req, filial))) {
		const [e] = await consultar(`SELECT TRIM(RAZAO_SOCIAL) razao_social, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero,
			TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) estado, TRIM(CEP) cep FROM ${P()}_principal.empresas WHERE FILIAL = :f`, { f: n(filial) });
		if (e) empresa = e;
	}
	const titulo = { codigo: 0, documento: '000123', parcela: 2, valor: 1250.9, vencimento: dia(-5), cliente: 0, filial: n(filial) };
	return {
		titulo,
		ctx: {
			empresa,
			cliente: {
				nome: 'Cliente Exemplo Ltda', cpf: '12.345.678/0001-90', rg: '1234567890', endereco: 'Avenida dos Exemplos, 500', bairro: 'Jardim Modelo',
				cidade: 'Maringá', estado: 'PR', cep: '87000-000', telefone_com: '(44) 3000-0000', email: 'financeiro@cliente-exemplo.com.br',
			},
			nota: { numero: 4567, serie: '1' },
			pix: '00020126580014br.gov.bcb.pix0136exemplo-de-pix-copia-e-cola5204000053039865406125090',
			link: 'https://pagamento.exemplo.com.br/abc123',
			vencidos: [
				{ documento: '000123', parcela: 1, valor: 1250.9, vencimento: dia(-35) },
				{ documento: '000123', parcela: 2, valor: 1250.9, vencimento: dia(-5) },
			],
			aVencer: [
				{ documento: '000123', parcela: 3, valor: 1250.9, vencimento: dia(25) },
				{ documento: '000150', parcela: 1, valor: 480, vencimento: dia(40) },
			],
		},
	};
}

/** Troca as variáveis {{nome}} / [nome] do texto do modelo do XKEYchat pelos valores. */
function preencherModelo(textoModelo, valores) {
	return String(textoModelo || '')
		.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (inteiro, id) => (Object.prototype.hasOwnProperty.call(valores, id) ? valores[id] : inteiro))
		.replace(/\[([^[\]\r\n]{1,60})\]/g, (inteiro, id) => (Object.prototype.hasOwnProperty.call(valores, t(id)) ? valores[t(id)] : inteiro));
}

/**
 * Prévia com um título fictício: { formato, html | texto, variaveis }. E-mail: o HTML do modelo com os valores
 * (escapados); WhatsApp texto: o texto; modelos aprovados: o texto do modelo do XKEYchat com as variáveis preenchidas.
 */
async function previa(req, corpo = {}) {
	const formato = t(corpo.formato);
	if (!FORMATOS[formato]) throw new ErroModeloCarta('invalido', 'Escolha o formato do modelo.');
	const { titulo, ctx } = await contextoFicticio(req, corpo.filial);
	if (carta.FORMATOS_MODELO.includes(formato)) {
		const valores = {};
		for (const v of lerVariaveis(corpo.variaveis)) valores[v.id] = carta.montar(v.valor, titulo, ctx).replace(/\r\n/g, '\n').trim();
		return { formato, texto: preencherModelo(corpo.template_texto, valores), variaveis: valores };
	}
	const texto = String(corpo.texto ?? '').replace(/\r?\n/g, '\r\n');
	if (formato === 'EMAIL_HTML') return { formato, html: carta.montar(texto, titulo, ctx, { html: true }) };
	return { formato, texto: carta.montar(texto, titulo, ctx).replace(/\r\n/g, '\n') };
}

/** Modelos aprovados do XKEYchat que servem ao formato (pelo tipo do canal, como o desktop) e só os ativos. */
function templatesDoFormato(templates, canais, formato) {
	const tipos = TIPOS_CANAL[formato] || [];
	const tipoDoCanal = new Map(canais.map((c) => [c.id, t(c.tipo)]));
	return templates.filter((tp) => {
		if (tp.ativo === false) return false;
		const tipo = tipoDoCanal.get(tp.canal);
		// Sem canal no modelo ou canal sem tipo informado: entra (o XKEYchat nem sempre devolve o tipo)
		return !tp.canal || !tipo || tipos.includes(tipo);
	});
}

module.exports = {
	ErroModeloCarta, FORMATOS, ANEXOS, VARIAVEIS, TIPOS_CANAL, caracteresInvalidos, codificar, lerVariaveis,
	ler, detalhar, listar, incluir, alterar, excluir, usos, descreverUsos, previa, preencherModelo, templatesDoFormato,
};
