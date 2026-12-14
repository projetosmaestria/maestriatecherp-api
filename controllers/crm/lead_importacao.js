const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const { colunasExistentes } = require('../../utils/parametros_cliente');
const regras = require('./lead_regras');
const lead = require('./lead');

/*
 * CRM e BI > Leads, Etapa 4b (decisão 23 de docs/crm/01_leads_levantamento.md):
 *
 * - Importação por planilha (untLeads.pas, aba de importação; claLeads.pas TListaLeads.GravarLeads): o front lê o
 *   arquivo XLSX/CSV e manda as linhas já ligadas aos campos; aqui cada linha é validada, procurada entre os leads
 *   existentes (mesmo e-mail, CPF/CNPJ ou telefone, também entre as linhas anteriores do mesmo arquivo) e gravada
 *   como um lead novo pela mesma rotina do cadastro (lead.gravarNovo). Duplicado: ignorar, acrescentar o evento da
 *   importação ao lead que já existe (o que o desktop fazia) ou criar marcado como possível duplicado. Precisa da
 *   191.10 (Importar Leads) e da 191.14 (Importar Leads por Arquivo), como no desktop. Acima de 1.000 linhas a gravação
 *   vai para segundo plano e o sino avisa no fim.
 * - Telefones (formataFoneImportacaoLead do desktop): DDD padrão da empresa da estratégia (empresas.DDD_PADRAO_IMPORTACAO_LEADS)
 *   para os números sem DDD; o 9 só é acrescentado em número de celular (o desktop punha o 9 também em telefone fixo).
 * - Padrões por evento (crm_parametros_evento, u_cadastroParametroEvento.pas): estratégia, fase, situação e os campos
 *   que já vêm marcados na importação daquele evento. Leitura com 195.01 ou 191.10; gravação com 195.03.
 * - Indicações (u_cadastroCrmIndicacoes.pas): leads novos indicados por um lead, com 191.02; o indicado guarda quem
 *   indicou (LIG_ID_LEAD) e o usuário fica como operador e captador (no desktop também vendedor e quem cadastrou).
 *
 * Defeitos do desktop corrigidos: duplicidade só com nome, e-mail, CPF e telefone todos iguais e SQL concatenado;
 * importação sem transação e parando no primeiro erro; CPF e e-mail inválidos gravados como vieram.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });

const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const LIMITE_LINHAS = 20000;
const LIMITE_NA_HORA = 1000;
const LOTE_BUSCA = 500;
const MAX_ERROS_LISTADOS = 200;

/** Campos que a planilha pode trazer, na ordem da tela, com a coluna de crm_parametros_evento que os marca por padrão. */
const CAMPOS = [
	{ chave: 'nome', rotulo: 'Nome', obrigatorio: true, sinonimos: ['nome', 'nome completo', 'razao social', 'lead', 'cliente', 'contato', 'descricao'] },
	{ chave: 'cpf_cnpj', rotulo: 'CPF/CNPJ', padrao: 'CPF_CNPJ', sinonimos: ['cpf', 'cnpj', 'cpf/cnpj', 'cpf cnpj', 'documento'] },
	{ chave: 'telefone', rotulo: 'Telefone', padrao: 'TELEFONE', sinonimos: ['telefone', 'fone', 'celular', 'whatsapp', 'telefone 1', 'telefone1'] },
	{ chave: 'telefone2', rotulo: 'Telefone 2', padrao: 'TELEFONE2', sinonimos: ['telefone 2', 'telefone2', 'fone 2', 'celular 2'] },
	{ chave: 'telefone3', rotulo: 'Telefone 3', padrao: 'TELEFONE3', sinonimos: ['telefone 3', 'telefone3', 'fone 3', 'celular 3'] },
	{ chave: 'nascimento', rotulo: 'Nascimento', padrao: 'DATA_NASCIMENTO', sinonimos: ['nascimento', 'data de nascimento', 'data nascimento', 'aniversario'] },
	{ chave: 'email', rotulo: 'E-mail', padrao: 'EMAIL', sinonimos: ['email', 'e-mail', 'e mail', 'correio eletronico'] },
	{ chave: 'cep', rotulo: 'CEP', padrao: 'CEP', sinonimos: ['cep'] },
	{ chave: 'endereco', rotulo: 'Endereço', padrao: 'ENDERECO', sinonimos: ['endereco', 'logradouro', 'rua'] },
	{ chave: 'bairro', rotulo: 'Bairro', padrao: 'BAIRRO', sinonimos: ['bairro'] },
	{ chave: 'cidade', rotulo: 'Cidade', padrao: 'LOCALIDADE', sinonimos: ['cidade', 'municipio', 'localidade'] },
	{ chave: 'uf', rotulo: 'UF', padrao: 'UF', sinonimos: ['uf', 'estado'] },
	{ chave: 'observacao', rotulo: 'Observação', padrao: 'OBS', sinonimos: ['observacao', 'observacoes', 'obs', 'anotacoes'] },
];
const DUPLICADOS = {
	ignorar: 'Ignorar a linha',
	evento: 'Acrescentar o evento ao lead que já existe',
	criar: 'Cadastrar mesmo assim, marcado como possível duplicado',
};

/* ---------- permissões ---------- */

async function semPermissaoImportar(req, res) {
	for (const f of ['10', '14']) {
		if (!(await regras.pode(req, f))) {
			res.status(403).json({ message: regras.mensagemPermissao(f) });
			return true;
		}
	}
	return false;
}

const CAMINHO_EVENTOS = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; 195 - Lista de Eventos';
const mensagemEventos = (funcao, nome, acao) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_EVENTOS} &gt; Marcar ${nome} (195.${funcao})</small>`;

/* ---------- telefones e datas ---------- */

/**
 * Telefone da planilha → (DD)NNNNN-NNNN, ou { erro }. Tira +55, o 0 da operadora e espaços; sem DDD usa o DDD padrão;
 * o 9 só entra em celular de 8 dígitos (começa com 6 a 9).
 */
function normalizarTelefone(valor, ddd) {
	let d = digitos(valor);
	if (!d) return { vazio: true };
	if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
	if (d.length === 12 && d.startsWith('0')) d = d.slice(1);
	if (d.length > 11 && d.startsWith('0')) d = d.replace(/^0+/, '');
	if (d.length > 11) d = d.slice(0, 11);
	if (d.length < 8) return { erro: `telefone "${texto(valor)}" com poucos dígitos` };
	const dddOk = /^[1-9][1-9]$/.test(String(ddd || ''));
	if (d.length <= 9) {
		if (!dddOk) return { erro: `telefone "${texto(valor)}" sem DDD (a empresa não tem DDD padrão para a importação)` };
		if (d.length === 8 && /^[6-9]/.test(d)) d = `9${d}`;
		d = `${ddd}${d}`;
	} else if (d.length === 10 && /^[6-9]/.test(d.charAt(2))) d = `${d.slice(0, 2)}9${d.slice(2)}`;
	if (!/^[1-9][1-9]/.test(d)) return { erro: `telefone "${texto(valor)}" com DDD inválido` };
	return { telefone: lead.mascararTelefone(d), digitos: d, tipo: d.length === 11 ? 'CELULAR' : 'RESIDENCIAL' };
}

/** Data da planilha (dd/mm/aaaa, dd/mm/aa, aaaa-mm-dd ou número de série do Excel) → aaaa-mm-dd ou ''. */
function normalizarData(valor) {
	const v = texto(valor);
	if (!v) return '';
	let a; let m; let d;
	let r = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
	if (r) { [, d, m, a] = r; if (a.length === 2) a = Number(a) > Number(String(new Date().getFullYear()).slice(2)) ? `19${a}` : `20${a}`; }
	r = r || v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
	if (r && !a) [, a, m, d] = r;
	if (!r && /^\d{4,5}(\.\d+)?$/.test(v)) {
		const data = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 86400000);
		return data.toISOString().slice(0, 10);
	}
	if (!a) return null;
	const iso = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
	const t = new Date(`${iso}T00:00:00Z`);
	return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

/* ---------- padrões ---------- */

/** DDD padrão da importação na empresa (empresas.DDD_PADRAO_IMPORTACAO_LEADS); '' quando vazio, "00" ou sem a coluna. */
async function dddPadrao(empresa) {
	if (!Number(empresa)) return '';
	if (!(await colunasExistentes('empresas', ['DDD_PADRAO_IMPORTACAO_LEADS']).catch(() => [])).length) return '';
	const [e] = await consultar(`SELECT DDD_PADRAO_IMPORTACAO_LEADS ddd FROM ${PRI()}.empresas WHERE FILIAL = :empresa LIMIT 1`, { empresa: Number(empresa) }).catch(() => []);
	const ddd = digitos(e && e.ddd);
	return /^[1-9][1-9]$/.test(ddd) ? ddd : '';
}

/** Padrões do evento (crm_parametros_evento) ou null. */
async function padroesDoEvento(evento) {
	const [p] = await consultar(`SELECT pe.*, TRIM(est.DESCRICAO) estrategia_nome, TRIM(fs.DESCRICAO) fase_nome, TRIM(si.DESCRICAO) situacao_nome
		FROM ${PRI()}.crm_parametros_evento pe
		LEFT JOIN ${PRI()}.crm_estrategia est ON est.ID_ESTRATEGIA = pe.LIG_ID_ESTRATEGIA
		LEFT JOIN ${PUB()}.cad_status fs ON fs.CODIGO = pe.LIG_ID_FASE
		LEFT JOIN ${PUB()}.cad_status si ON si.CODIGO = pe.LIG_ID_SITUACAO
		WHERE pe.LIG_ID_EVENTO = :evento LIMIT 1`, { evento: Number(evento) || 0 });
	if (!p) return null;
	const n = (v) => (Number(v) > 0 ? Number(v) : null);
	return {
		estrategia: n(p.LIG_ID_ESTRATEGIA), estrategia_nome: p.estrategia_nome || '',
		fase: n(p.LIG_ID_FASE), fase_nome: p.fase_nome || '',
		situacao: n(p.LIG_ID_SITUACAO), situacao_nome: p.situacao_nome || '',
		campos: CAMPOS.filter((c) => c.obrigatorio || String(p[c.padrao] || '').toUpperCase() === 'S').map((c) => c.chave),
	};
}

/** GET /crm_lead/importacao/padroes?evento=N — campos, opções de duplicado, padrões do evento e DDD padrão. */
async function padroes(req, res) {
	if (await semPermissaoImportar(req, res)) return;
	try {
		const evento = Number(req.query.evento) || 0;
		const pe = evento ? await padroesDoEvento(evento) : null;
		let empresa = null;
		const estrategia = Number(req.query.estrategia) || (pe && pe.estrategia) || 0;
		if (estrategia) {
			const [e] = await consultar(`SELECT LIG_ID_EMPRESA empresa FROM ${PRI()}.crm_estrategia WHERE ID_ESTRATEGIA = :estrategia`, { estrategia });
			empresa = e ? Number(e.empresa) || null : null;
		}
		const empresaFinal = await regras.empresaDoLead(empresa);
		res.json({
			campos: CAMPOS.map(({ chave, rotulo, obrigatorio, sinonimos }) => ({ chave, rotulo, obrigatorio: !!obrigatorio, sinonimos })),
			duplicados: Object.entries(DUPLICADOS).map(([valor, rotulo]) => ({ valor, rotulo })),
			evento: pe,
			ddd: await dddPadrao(empresaFinal),
			dias_vencimento: await regras.diasVencimento(empresaFinal),
			limite_linhas: LIMITE_LINHAS, limite_na_hora: LIMITE_NA_HORA,
		});
	} catch (erro) {
		console.error('Erro ao carregar os padrões da importação de leads:', erro);
		res.status(500).json({ message: 'Erro ao carregar os padrões da importação.' });
	}
}

/* ---------- configuração e linhas ---------- */

/**
 * Valida a configuração da importação (uma vez): evento, estratégia, fase, situação, vencimento, responsáveis,
 * indicado por e o tratamento dos duplicados. Usa lead.montar com um nome fictício para as mesmas regras do cadastro.
 */
async function conferirConfiguracao(req, c) {
	const problemas = [];
	const duplicados = DUPLICADOS[c.duplicados] ? c.duplicados : null;
	if (!duplicados) problemas.push('Escolha o que fazer com os leads que já existem.');
	const base = {
		nome: 'Conferência', evento: c.evento, estrategia: c.estrategia, fase: c.fase, situacao: c.situacao, vencimento: c.vencimento,
		vendedor: c.vendedor, operador: c.operador, captador: c.captador, indicado_por: c.indicado_por, probabilidade: c.probabilidade,
	};
	const m = await lead.montar(req, base, null);
	problemas.push(...m.problemas);
	if (m.negado) problemas.push(m.negado);
	return { problemas, duplicados, montagem: m, base };
}

/** Lê uma linha da planilha: devolve { dados (corpo para lead.montar), avisos, problemas, chaves de duplicidade }. */
function lerLinha(linha, ddd) {
	const avisos = [];
	const problemas = [];
	const v = (chave) => texto(linha && linha[chave]);
	const dados = {};
	const nome = v('nome');
	if (!nome) problemas.push('sem o nome');
	else dados.nome = nome.length > 100 ? nome.slice(0, 100) : nome;
	if (nome.length > 100) avisos.push('nome cortado em 100 caracteres');

	// Sem pontuação, com as letras do CNPJ alfanumérico; o Excel guarda CPF/CNPJ como número e perde os zeros da frente
	let doc = String(v('cpf_cnpj') ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
	if (doc.length >= 9 && doc.length < 11) doc = doc.padStart(11, '0');
	else if (doc.length >= 12 && doc.length < 14) doc = doc.padStart(14, '0');
	if (doc) {
		const valido = (doc.length === 11 && lead.cpfValido(doc)) || (doc.length === 14 && lead.cnpjValido(doc));
		if (valido) { dados.cpf_cnpj = doc; dados.tipo_pessoa = doc.length === 14 ? 'JURIDICA' : 'FISICA'; } else avisos.push(`CPF/CNPJ "${v('cpf_cnpj')}" inválido (não importado)`);
	}
	const email = v('email').replace(/\s/g, '');
	if (email) {
		if (email.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) dados.email = email;
		else avisos.push(`e-mail "${email}" inválido (não importado)`);
	}
	const nasc = normalizarData(v('nascimento'));
	if (nasc === null) avisos.push(`nascimento "${v('nascimento')}" inválido (não importado)`);
	else if (nasc && nasc > new Date().toISOString().slice(0, 10)) avisos.push('nascimento no futuro (não importado)');
	else if (nasc) dados.nascimento = nasc;

	const contatos = [];
	for (const campo of ['telefone', 'telefone2', 'telefone3']) {
		const t = normalizarTelefone(v(campo), ddd);
		if (t.erro) avisos.push(`${t.erro} (não importado)`);
		else if (t.telefone && !contatos.some((x) => x.digitos === t.digitos)) contatos.push(t);
	}
	dados.contatos = contatos.map((t) => ({ tipo: t.tipo, telefone: t.telefone, observacao: 'Importado' }));

	const limites = { cep: 10, endereco: 100, bairro: 100, cidade: 100 };
	for (const [campo, tamanho] of Object.entries(limites)) {
		const x = v(campo);
		if (!x) continue;
		if (campo === 'cep') {
			const d = digitos(x);
			if (d.length === 8) dados.cep = `${d.slice(0, 5)}-${d.slice(5)}`;
			else avisos.push(`CEP "${x}" inválido (não importado)`);
		} else {
			dados[campo] = x.slice(0, tamanho);
			if (x.length > tamanho) avisos.push(`${campo === 'endereco' ? 'endereço' : campo} cortado em ${tamanho} caracteres`);
		}
	}
	const uf = v('uf').toUpperCase();
	if (uf) {
		if (/^[A-Z]{2}$/.test(uf)) dados.uf = uf;
		else avisos.push(`UF "${v('uf')}" inválida (não importada)`);
	}
	const obs = String(linha && linha.observacao !== undefined ? linha.observacao : '').trim();
	if (obs) dados.observacao = obs.slice(0, 20000);
	return {
		dados, avisos, problemas,
		chaves: { email: dados.email ? dados.email.toLowerCase() : '', documento: dados.cpf_cnpj || '', telefones: contatos.map((t) => t.digitos) },
	};
}

/* ---------- duplicidade em lote ---------- */

const pedacos = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n));
const variantesDocumento = (d) => [d, d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`];
const variantesTelefone = (d) => {
	const ddd = d.slice(0, 2); const n = d.slice(2); const corte = n.length - 4;
	return [d, `(${ddd})${n.slice(0, corte)}-${n.slice(corte)}`, `(${ddd}) ${n.slice(0, corte)}-${n.slice(corte)}`, `${ddd}${n}`, `(${ddd})${n}`, `${ddd} ${n}`];
};

/**
 * Índice dos leads que já existem com os e-mails, documentos e telefones das linhas (todos os leads, não só os
 * visíveis ao usuário: a duplicidade vale para a base inteira). Devolve { porEmail, porDoc, porFone } → { codigo, nome }.
 */
async function indiceExistentes(lidas) {
	const emails = [...new Set(lidas.map((l) => l.chaves.email).filter(Boolean))];
	const docs = [...new Set(lidas.map((l) => l.chaves.documento).filter(Boolean))];
	const fones = [...new Set(lidas.flatMap((l) => l.chaves.telefones))];
	const indice = { porEmail: new Map(), porDoc: new Map(), porFone: new Map() };
	const guardar = (mapa, chave, r) => { if (chave && !mapa.has(chave)) mapa.set(chave, { codigo: Number(r.codigo), nome: r.nome || '' }); };
	for (const p of pedacos(emails, LOTE_BUSCA)) {
		const r = await consultar(`SELECT ID_LEAD codigo, TRIM(DESCRICAO) nome, LOWER(TRIM(EMAIL)) email FROM ${PRI()}.crm_lead WHERE EMAIL IN (:p) ORDER BY ID_LEAD`, { p });
		r.forEach((x) => guardar(indice.porEmail, x.email, x));
	}
	for (const p of pedacos(docs, LOTE_BUSCA)) {
		const r = await consultar(`SELECT ID_LEAD codigo, TRIM(DESCRICAO) nome, CPF_CNPJ doc FROM ${PRI()}.crm_lead WHERE CPF_CNPJ IN (:v) ORDER BY ID_LEAD`, { v: p.flatMap(variantesDocumento) });
		r.forEach((x) => guardar(indice.porDoc, digitos(x.doc), x));
	}
	for (const p of pedacos(fones, LOTE_BUSCA)) {
		const r = await consultar(`SELECT l.ID_LEAD codigo, TRIM(l.DESCRICAO) nome, c.NUM_TELEFONE fone FROM ${PRI()}.crm_lead_contato c
			JOIN ${PRI()}.crm_lead l ON l.ID_LEAD = c.LIG_ID_LEAD WHERE c.NUM_TELEFONE IN (:v) ORDER BY l.ID_LEAD`, { v: p.flatMap(variantesTelefone) });
		r.forEach((x) => guardar(indice.porFone, digitos(x.fone), x));
	}
	return indice;
}

/** Lead que já existe (ou linha anterior do mesmo arquivo) com o mesmo e-mail, CPF/CNPJ ou telefone. */
function procurarNoIndice(indice, chaves) {
	const achou = [];
	if (chaves.email && indice.porEmail.has(chaves.email)) achou.push(['mesmo e-mail', indice.porEmail.get(chaves.email)]);
	if (chaves.documento && indice.porDoc.has(chaves.documento)) achou.push(['mesmo CPF/CNPJ', indice.porDoc.get(chaves.documento)]);
	for (const f of chaves.telefones) if (indice.porFone.has(f)) { achou.push(['mesmo telefone', indice.porFone.get(f)]); break; }
	if (!achou.length) return null;
	const primeiro = achou[0][1];
	return { ...primeiro, motivo: achou.filter(([, r]) => r.codigo === primeiro.codigo).map(([m]) => m).join(', ') };
}

function guardarNoIndice(indice, chaves, r) {
	if (chaves.email && !indice.porEmail.has(chaves.email)) indice.porEmail.set(chaves.email, r);
	if (chaves.documento && !indice.porDoc.has(chaves.documento)) indice.porDoc.set(chaves.documento, r);
	chaves.telefones.forEach((f) => { if (!indice.porFone.has(f)) indice.porFone.set(f, r); });
}

/* ---------- prévia e gravação ---------- */

function lerCorpo(req) {
	const b = req.body || {};
	const config = b.configuracao && typeof b.configuracao === 'object' ? b.configuracao : {};
	const linhas = Array.isArray(b.linhas) ? b.linhas : [];
	return { config, linhas };
}

async function empresaDaEstrategia(estrategia) {
	if (!Number(estrategia)) return regras.empresaDoLead(null);
	const [e] = await consultar(`SELECT LIG_ID_EMPRESA empresa FROM ${PRI()}.crm_estrategia WHERE ID_ESTRATEGIA = :estrategia`, { estrategia: Number(estrategia) });
	return regras.empresaDoLead(e ? e.empresa : null);
}

/** Corpo comum de previa e importar: confere a configuração e as linhas; devolve { erro (status/json) } ou o preparo. */
async function preparar(req) {
	const { config, linhas } = lerCorpo(req);
	if (!linhas.length) return { erro: [422, { message: 'A planilha não tem linhas para importar.', erros: ['A planilha não tem linhas para importar.'] }] };
	if (linhas.length > LIMITE_LINHAS) {
		const m = `A planilha tem ${linhas.length.toLocaleString('pt-BR')} linhas; o limite por importação é ${LIMITE_LINHAS.toLocaleString('pt-BR')}. Divida o arquivo.`;
		return { erro: [422, { message: m, erros: [m] }] };
	}
	const conf = await conferirConfiguracao(req, config);
	if (conf.problemas.length) return { erro: [422, { message: conf.problemas.join('<br>'), erros: conf.problemas }] };
	const ddd = await dddPadrao(await empresaDaEstrategia(config.estrategia));
	const lidas = linhas.map((l, i) => ({ numero: Number(l && l.linha) || i + 1, ...lerLinha(l, ddd) }));
	return { config, conf, lidas, ddd };
}

/** Situação de cada linha sem gravar (inclui duplicados entre as linhas do próprio arquivo). */
function classificar(lidas, indice, duplicados) {
	return lidas.map((l) => {
		if (l.problemas.length) return { linha: l.numero, nome: l.dados.nome || '', situacao: 'erro', problemas: l.problemas, avisos: l.avisos };
		const dup = procurarNoIndice(indice, l.chaves);
		const r = { linha: l.numero, nome: l.dados.nome, situacao: 'novo', avisos: l.avisos };
		if (dup) {
			r.duplicado = dup;
			r.situacao = duplicados === 'ignorar' ? 'ignorado' : duplicados === 'evento' ? 'evento' : 'duplicado';
		}
		if (!dup || duplicados === 'criar') guardarNoIndice(indice, l.chaves, { codigo: 0, nome: l.dados.nome, linha: l.numero });
		return r;
	});
}

const totais = (lista) => lista.reduce((t, r) => { t[r.situacao] = (t[r.situacao] || 0) + 1; if (r.avisos && r.avisos.length) t.com_avisos += 1; return t; },
	{ novo: 0, duplicado: 0, evento: 0, ignorado: 0, erro: 0, com_avisos: 0 });

/** POST /crm_lead/importacao/previa — { configuracao, linhas } → { linhas: [{ linha, nome, situacao, duplicado, avisos, problemas }], totais, ddd }. */
async function previa(req, res) {
	if (await semPermissaoImportar(req, res)) return;
	try {
		const p = await preparar(req);
		if (p.erro) return res.status(p.erro[0]).json(p.erro[1]);
		const indice = await indiceExistentes(p.lidas);
		const lista = classificar(p.lidas, indice, p.conf.duplicados);
		res.json({ linhas: lista, totais: totais(lista), ddd: p.ddd, na_hora: p.lidas.length <= LIMITE_NA_HORA });
	} catch (erro) {
		console.error('Erro na prévia da importação de leads:', erro);
		res.status(500).json({ message: 'Erro ao conferir a planilha.' });
	}
}

/** Acrescenta o evento ao lead que já existe (crm_lead_eventos), se ainda não for o evento dele. */
async function acrescentarEvento(leadId, evento, usuario) {
	const [l] = await consultar(`SELECT LIG_ID_EVENTO e FROM ${PRI()}.crm_lead WHERE ID_LEAD = :lead`, { lead: leadId });
	if (!l) return false;
	if (Number(l.e) === Number(evento)) return false;
	const [ja] = await consultar(`SELECT 1 x FROM ${PRI()}.crm_lead_eventos WHERE LIG_ID_LEAD = :lead AND LIG_ID_EVENTO = :evento`, { lead: leadId, evento });
	if (ja) return false;
	await principal.transaction(async (transaction) => {
		await executar(`INSERT INTO ${PRI()}.crm_lead_eventos (LIG_ID_LEAD, LIG_ID_EVENTO, DATACADASTRO, LIG_ID_COLABORADOR) VALUES (:lead, :evento, NOW(), :usuario)`,
			{ lead: leadId, evento, usuario: usuario || null }, transaction);
		await lead.registrarHistorico(leadId, usuario, ['Evento acrescentado pela importação de leads.'], transaction);
	});
	return true;
}

/**
 * Grava as linhas (cada lead na sua transação: um erro numa linha não desfaz as outras). Devolve o resumo
 * { criados, eventos, ignorados, duplicados, erros, ja_tinha_evento, linhas_erro, codigos }.
 */
async function gravar(req, p) {
	const usuario = await lead.usuarioDoDesktop(req);
	const indice = await indiceExistentes(p.lidas);
	const r = { criados: 0, duplicados: 0, eventos: 0, ja_tinha_evento: 0, ignorados: 0, erros: 0, linhas_erro: [], codigos: [] };
	const erro = (l, msgs) => { r.erros += 1; if (r.linhas_erro.length < MAX_ERROS_LISTADOS) r.linhas_erro.push({ linha: l.numero, nome: l.dados.nome || '', problemas: msgs }); };
	const evento = Number(p.config.evento);
	const logs = [];
	for (const l of p.lidas) {
		if (l.problemas.length) { erro(l, l.problemas); continue; }
		const dup = procurarNoIndice(indice, l.chaves);
		if (dup && p.conf.duplicados === 'ignorar') { r.ignorados += 1; continue; }
		if (dup && p.conf.duplicados === 'evento') {
			try {
				if (await acrescentarEvento(dup.codigo, evento, usuario)) r.eventos += 1; else r.ja_tinha_evento += 1;
			} catch (e) { console.error('Importação de leads (evento):', e); erro(l, ['não foi possível acrescentar o evento ao lead que já existe']); }
			continue;
		}
		try {
			const corpo = { ...p.conf.base, ...l.dados, duplicado_de: dup ? dup.codigo : undefined };
			const m = await lead.montar(req, corpo, null);
			if (m.problemas.length || m.negado) { erro(l, m.problemas.length ? m.problemas : [m.negado]); continue; }
			const id = await lead.gravarNovo(req, m, { usuario, historico: 'Lead cadastrado pela importação de planilha.' });
			r.codigos.push(id);
			if (dup) r.duplicados += 1; else r.criados += 1;
			guardarNoIndice(indice, l.chaves, { codigo: id, nome: l.dados.nome });
			logs.push({ codigo: id, nome: l.dados.nome, email: l.dados.email || '', cpf_cnpj: l.dados.cpf_cnpj || '', duplicado_de: dup ? dup.codigo : null });
		} catch (e) {
			console.error('Importação de leads (linha):', e);
			erro(l, ['erro ao gravar o lead']);
		}
	}
	if (logs.length) {
		await auditoria.registrarLote(req, logs.map((x) => ({
			tabela: 'crm_lead', entidade: 'Lead', registroId: x.codigo, acao: 'I', antes: null,
			depois: { nome: x.nome, email: x.email, cpf_cnpj: x.cpf_cnpj, evento: evento, duplicado_de: x.duplicado_de, origem: 'Importação de planilha' },
			rotulos: { ...lead.ROTULOS, origem: 'Origem' },
		})));
	}
	return r;
}

function textoResumo(r) {
	const partes = [`${r.criados} lead(s) cadastrado(s)`];
	if (r.duplicados) partes.push(`${r.duplicados} cadastrado(s) como possível duplicado`);
	if (r.eventos) partes.push(`evento acrescentado a ${r.eventos} lead(s) que já existiam`);
	if (r.ja_tinha_evento) partes.push(`${r.ja_tinha_evento} já tinham o evento`);
	if (r.ignorados) partes.push(`${r.ignorados} ignorado(s) por já existirem`);
	if (r.erros) partes.push(`${r.erros} linha(s) com erro`);
	return `${partes.join(', ')}.`;
}

/** POST /crm_lead/importacao — { configuracao, linhas }; até 1.000 linhas responde o resumo, acima vai para segundo plano (202). */
async function importar(req, res) {
	if (await semPermissaoImportar(req, res)) return;
	try {
		const p = await preparar(req);
		if (p.erro) return res.status(p.erro[0]).json(p.erro[1]);
		if (p.lidas.length <= LIMITE_NA_HORA) {
			const r = await gravar(req, p);
			return res.json({ segundo_plano: false, ...r, message: textoResumo(r) });
		}
		const titulo = `Importação de leads: ${p.lidas.length.toLocaleString('pt-BR')} linhas`;
		const id = await notificacao.criar(Number(req.userId), {
			tipo: 'PROCESSAMENTO', titulo, situacao: 'P', link: 'crm/leads',
			mensagem: 'Em processamento. Cada lead é gravado à parte: os já importados ficam gravados mesmo se a rotina parar.',
		});
		res.status(202).json({
			segundo_plano: true, notificacao: id,
			message: `São ${p.lidas.length.toLocaleString('pt-BR')} linhas: a importação foi para segundo plano. O sino avisa quando terminar.`,
		});
		setImmediate(async () => {
			try {
				const r = await gravar(req, p);
				const erros = r.linhas_erro.slice(0, 30).map((e) => `Linha ${e.linha}${e.nome ? ` (${e.nome})` : ''}: ${e.problemas.join('; ')}`);
				await notificacao.concluir(id, {
					situacao: 'C', titulo: `${titulo}: concluída`,
					mensagem: `${textoResumo(r)}${erros.length ? `\n\n${erros.join('\n')}${r.erros > erros.length ? `\n… e mais ${r.erros - erros.length} linha(s) com erro.` : ''}` : ''}`,
				});
			} catch (erro) {
				console.error('Importação de leads (segundo plano):', erro);
				await notificacao.concluir(id, {
					situacao: 'E', titulo: `${titulo}: interrompida`,
					mensagem: 'A importação parou com erro. Os leads já gravados ficaram; importe de novo a planilha com a opção de ignorar os que já existem.',
				}).catch((e) => console.error('Importação de leads (notificação):', e));
			}
		});
		return undefined;
	} catch (erro) {
		console.error('Erro na importação de leads:', erro);
		return res.status(500).json({ message: 'Erro ao importar os leads.' });
	}
}

/* ---------- indicações ---------- */

/**
 * POST /crm_lead/:id/indicacoes (191.02) — { evento, estrategia, fase, indicacoes: [{ nome, email, telefone, observacao }] }.
 * Tudo ou nada: com qualquer linha inválida responde 422 com todas. Cada indicado é um lead novo com "indicado por" o
 * lead, o usuário como operador e captador, e é marcado como possível duplicado se já houver lead parecido.
 */
async function indicacoes(req, res) {
	if (await regras.semPermissao(req, res, '02')) return;
	try {
		const id = helper.verificarDecodificarPk(req.params.id);
		const indicador = await regras.leadVisivel(req, id);
		if (!indicador) return res.status(404).json({ message: 'Lead não encontrado.' });
		const b = req.body || {};
		const lista = (Array.isArray(b.indicacoes) ? b.indicacoes : []).filter((x) => x && texto(x.nome || x.email || x.telefone));
		const problemas = [];
		if (!lista.length) problemas.push('Informe ao menos uma indicação.');
		if (lista.length > 50) problemas.push('No máximo 50 indicações de uma vez.');
		const usuario = await lead.usuarioDoDesktop(req);
		const ddd = await dddPadrao(await empresaDaEstrategia(b.estrategia));
		const montados = [];
		for (const [i, x] of lista.entries()) {
			const rotulo = `Indicação ${i + 1}`;
			const nome = texto(x.nome);
			const t = normalizarTelefone(x.telefone, ddd);
			if (t.erro) problemas.push(`${rotulo}: ${t.erro}.`);
			const obs = texto(x.observacao);
			const corpo = {
				nome, email: texto(x.email), evento: b.evento, estrategia: b.estrategia, fase: b.fase,
				operador: usuario || undefined, captador: usuario || undefined, indicado_por: indicador.id,
				observacao: `Contato indicado por ${indicador.id} - ${indicador.nome}${obs ? `\n${obs}` : ''}`,
				contatos: t.telefone ? [{ tipo: t.tipo, telefone: t.telefone, observacao: `Indicado por ${indicador.nome}`.slice(0, 255) }] : [],
			};
			const m = await lead.montar(req, corpo, null);
			m.problemas.forEach((pr) => problemas.push(`${rotulo}: ${pr}`));
			montados.push({ m, corpo, chaves: { email: corpo.email.toLowerCase(), documento: '', telefones: t.digitos ? [t.digitos] : [] } });
		}
		if (problemas.length) return res.status(422).json({ message: [...new Set(problemas)].join('<br>'), erros: [...new Set(problemas)] });
		const indice = await indiceExistentes(montados);
		const criados = [];
		for (const x of montados) {
			const dup = procurarNoIndice(indice, x.chaves);
			if (dup) x.m.colunas.LEAD_DUPLICIDADE_ORIGEM_ID = dup.codigo;
			const novo = await lead.gravarNovo(req, x.m, { usuario, historico: `Lead indicado por ${indicador.id} - ${indicador.nome}.` });
			guardarNoIndice(indice, x.chaves, { codigo: novo, nome: x.corpo.nome });
			criados.push({ codigo: novo, nome: x.corpo.nome, duplicado_de: dup ? dup.codigo : null });
		}
		await lead.registrarHistorico(indicador.id, usuario, [`Indicou ${criados.length} lead(s): ${criados.map((c) => `${c.codigo} - ${c.nome}`).join(', ')}`.slice(0, 2000)]);
		await auditoria.registrarLote(req, criados.map((c) => ({
			tabela: 'crm_lead', entidade: 'Lead', registroId: c.codigo, acao: 'I', antes: null,
			depois: { nome: c.nome, indicado_por: `${indicador.id} - ${indicador.nome}`, duplicado_de: c.duplicado_de },
			rotulos: lead.ROTULOS,
		})));
		res.status(201).json({ criados, message: `${criados.length} indicação(ões) cadastrada(s).` });
	} catch (erro) {
		console.error('Erro ao cadastrar as indicações do lead:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar as indicações.' });
	}
}

/* ---------- padrões do evento (cadastro de Eventos) ---------- */

/** GET /crm_evento/:id/padroes_leads (195.01 ou 191.10) */
async function lerPadroesEvento(req, res) {
	if (!(await helper.verificarPermissao('195.01', req.userId)) && !(await regras.pode(req, '10'))) {
		return res.status(403).json({ message: mensagemEventos('01', 'Visualizar', 'consultar os eventos') });
	}
	try {
		const evento = Number(req.params.id) || 0;
		const p = await padroesDoEvento(evento);
		// Listas para o card "Padrões para leads" do cadastro de Eventos (estratégias liberadas ao usuário, com as fases)
		const l = await require('./lead_filtros').listas(req);
		const ids = l.estrategias.map((e) => Number(e.valor));
		const fases = ids.length ? await consultar(`SELECT f.LIG_ID_ESTRATEGIA estrategia, f.LIG_ID_FASE codigo, TRIM(st.DESCRICAO) descricao
			FROM ${PRI()}.crm_estrategia_fase f LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = f.LIG_ID_FASE
			WHERE f.LIG_ID_ESTRATEGIA IN (:ids) ORDER BY f.LIG_ID_ESTRATEGIA, f.PRIORIDADE, f.ID_REGISTRO`, { ids }) : [];
		res.json({
			evento, padroes: p,
			campos: CAMPOS.map(({ chave, rotulo, obrigatorio }) => ({ chave, rotulo, obrigatorio: !!obrigatorio })),
			estrategias: l.estrategias.map((e) => ({
				codigo: Number(e.valor), descricao: e.texto, fases: fases.filter((f) => Number(f.estrategia) === Number(e.valor)).map((f) => ({ codigo: Number(f.codigo), descricao: f.descricao || '' })),
			})),
			situacoes: l.situacoes.map((x) => ({ codigo: Number(x.valor), descricao: x.texto })),
		});
	} catch (erro) {
		console.error('Erro ao ler os padrões de leads do evento:', erro);
		res.status(500).json({ message: 'Erro ao ler os padrões para leads do evento.' });
	}
}

/**
 * PUT /crm_evento/:id/padroes_leads (195.03) — { estrategia, fase, situacao, campos: [] }; sem estratégia apaga os
 * padrões. A tabela exige estratégia, fase e situação (chaves estrangeiras do desktop): os três são obrigatórios.
 */
async function gravarPadroesEvento(req, res) {
	if (!(await helper.verificarPermissao('195.03', req.userId))) return res.status(403).json({ message: mensagemEventos('03', 'Alterar', 'alterar eventos') });
	try {
		const evento = Number(req.params.id) || 0;
		const [ev] = await consultar(`SELECT id, TRIM(descricao) descricao FROM ${PRI()}.crm_eventos WHERE id = :evento`, { evento });
		if (!ev) return res.status(404).json({ message: 'Evento não encontrado.' });
		const b = req.body || {};
		const antes = await padroesDoEvento(evento);
		const estrategia = Number(b.estrategia) || 0;
		if (!estrategia) {
			if (antes) {
				await executar(`DELETE FROM ${PRI()}.crm_parametros_evento WHERE LIG_ID_EVENTO = :evento`, { evento });
				await auditoria.registrar(req, { tabela: 'crm_eventos', entidade: 'Evento', registroId: evento, acao: 'A', antes: paraLog(antes), depois: paraLog(null), rotulos: ROTULOS_PADROES });
			}
			return res.json({ evento, padroes: null });
		}
		const problemas = [];
		const fase = Number(b.fase) || 0;
		const situacao = Number(b.situacao) || 0;
		const [est] = await consultar(`SELECT ID_ESTRATEGIA id FROM ${PRI()}.crm_estrategia WHERE ID_ESTRATEGIA = :estrategia`, { estrategia });
		if (!est) problemas.push(`A estratégia ${estrategia} não existe.`);
		if (!fase) problemas.push('Escolha a fase em que os leads do evento começam.');
		else if (est) {
			const [f] = await consultar(`SELECT 1 x FROM ${PRI()}.crm_estrategia_fase WHERE LIG_ID_ESTRATEGIA = :estrategia AND LIG_ID_FASE = :fase`, { estrategia, fase });
			if (!f) problemas.push('A fase escolhida não faz parte da estratégia.');
		}
		if (!situacao) problemas.push('Escolha a situação dos leads do evento.');
		else {
			if (!(await lead.situacaoDoLead(situacao))) problemas.push('A situação escolhida não está marcada como "situação do lead" no cadastro de Status.');
		}
		const campos = new Set((Array.isArray(b.campos) ? b.campos : []).map(String));
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });
		const valores = { evento, estrategia, fase, situacao };
		CAMPOS.filter((c) => c.padrao).forEach((c) => { valores[c.padrao] = campos.has(c.chave) ? 'S' : 'N'; });
		const nomes = CAMPOS.filter((c) => c.padrao).map((c) => c.padrao);
		await executar(`INSERT INTO ${PRI()}.crm_parametros_evento (LIG_ID_EVENTO, LIG_ID_ESTRATEGIA, LIG_ID_FASE, LIG_ID_SITUACAO, ${nomes.join(', ')})
			VALUES (:evento, :estrategia, :fase, :situacao, ${nomes.map((n) => `:${n}`).join(', ')})
			ON DUPLICATE KEY UPDATE LIG_ID_ESTRATEGIA = VALUES(LIG_ID_ESTRATEGIA), LIG_ID_FASE = VALUES(LIG_ID_FASE), LIG_ID_SITUACAO = VALUES(LIG_ID_SITUACAO),
			${nomes.map((n) => `${n} = VALUES(${n})`).join(', ')}`, valores);
		const depois = await padroesDoEvento(evento);
		await auditoria.registrar(req, { tabela: 'crm_eventos', entidade: 'Evento', registroId: evento, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS_PADROES });
		res.json({ evento, padroes: depois });
	} catch (erro) {
		console.error('Erro ao gravar os padrões de leads do evento:', erro);
		res.status(500).json({ message: 'Erro ao gravar os padrões para leads do evento.' });
	}
}

const ROTULOS_PADROES = {
	leads_estrategia: 'Leads: estratégia', leads_fase: 'Leads: fase', leads_situacao: 'Leads: situação', leads_campos: 'Leads: campos da importação',
};
const paraLog = (p) => ({
	leads_estrategia: p ? `${p.estrategia} - ${p.estrategia_nome}` : '', leads_fase: p ? `${p.fase} - ${p.fase_nome}` : '',
	leads_situacao: p && p.situacao ? `${p.situacao} - ${p.situacao_nome}` : '',
	leads_campos: p ? CAMPOS.filter((c) => p.campos.includes(c.chave)).map((c) => c.rotulo).join(', ') : '',
});

module.exports = {
	padroes, previa, importar, indicacoes, lerPadroesEvento, gravarPadroesEvento,
	// para os testes
	normalizarTelefone, normalizarData, lerLinha, classificar, procurarNoIndice, CAMPOS, LIMITE_NA_HORA, LIMITE_LINHAS,
};
