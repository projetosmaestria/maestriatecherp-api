const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { emUso } = require('../../utils/usos');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
const { colunasExistentes } = require('../../utils/parametros_cliente');
const filtros = require('./lead_filtros');
const regras = require('./lead_regras');
const tarefasCrm = require('./oportunidade_tarefas');

/*
 * CRM e BI > Leads (191 - CRM Lista de Leads; untLeads.pas, claLeads.pas e u_dashboardcrmlead.pas do SAX desktop):
 * tabela crm_lead do banco principal, com os telefones (crm_lead_contato), os eventos adicionais (crm_lead_eventos) e
 * as notas e o histórico automático (crm_lead_auditoria, que o desktop também mostra). Decisões de 12/12/2026 em
 * docs/crm/01_leads_levantamento.md; regras comuns (permissões, visibilidade, convertido) em lead_regras.js.
 *
 * Defeitos do desktop corrigidos: alterar o lead não mexe em SITUACAO/DATA_CONVERSAO (o desktop desmarcava o
 * convertido); telefone e evento retirados são apagados; atribuir operador/captador não muda o vencimento (salvo se
 * informado); a fase que encerra grava a situação do parâmetro "Situação do lead ao encerrar a estratégia" (o desktop
 * gravava um código de status de oportunidade); duplicidade por e-mail, CPF/CNPJ ou telefone; nota, situação e
 * conversão com permissão; tudo numa transação; supervisor muda a fase.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });
const { pode, mensagemPermissao, semPermissao } = regras;

const ROTULOS = {
	nome: 'Nome', tipo_pessoa: 'Tipo de pessoa', cpf_cnpj: 'CPF/CNPJ', email: 'E-mail', nascimento: 'Nascimento', evento: 'Evento',
	estrategia: 'Estratégia', fase: 'Fase', situacao: 'Situação', probabilidade: 'Probabilidade', vencimento: 'Vencimento',
	vendedor: 'Vendedor', operador: 'Operador', captador: 'Captador', indicado_por: 'Indicado por', observacao: 'Observação',
	cep: 'CEP', endereco: 'Endereço', bairro: 'Bairro', cidade: 'Cidade', uf: 'UF', contatos: 'Telefones', eventos: 'Eventos adicionais',
	retorno_usuario: 'Responsável pelo retorno', retorno_data_hora: 'Data do retorno', retorno_concluido: 'Retorno concluído',
	duplicado_de: 'Possível duplicado do lead', convertido: 'Convertido', cliente: 'Cliente', nota: 'Nota',
};
const PROBABILIDADE_TEXTO = Object.fromEntries(regras.PROBABILIDADES.map((p) => [p.valor, p.texto]));
const TIPO_CONTATO_TEXTO = Object.fromEntries([...regras.TIPOS_CONTATO, ...regras.TIPOS_CONTATO_LEITURA].map((t) => [t.valor, t.texto]));
const HISTORICO = 'HISTORICO';
const LIMITE_LOTE = 1000;

const texto = (v) => String(v ?? '').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const doisDigitos = (n) => String(n).padStart(2, '0');
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
};
const agora = () => {
	const d = new Date();
	return `${hoje()} ${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}:${doisDigitos(d.getSeconds())}`;
};
const somarDias = (data, dias) => {
	const d = new Date(`${data}T12:00:00`);
	d.setDate(d.getDate() + (Number(dias) || 0));
	return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
};
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) && String(v) > '1900-01-01';
const dataBr = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || '')) ? `${String(iso).slice(0, 10).split('-').reverse().join('/')}${String(iso).length > 10 ? ` ${String(iso).slice(11, 16)}` : ''}` : '');
const memo = (v) => (ehRtf(v) ? rtfParaTexto(v) : String(v || '')).trim();
const sim = (v) => v === true || v === 1 || v === '1' || v === 'S' || v === 's';
const responder422 = (res, problemas) => res.status(422).json({ message: problemas.join('<br>'), erros: problemas });
const verdadeiro = (c) => `UPPER(COALESCE(${c}, 'False')) = 'TRUE'`;
/** Coluna só com os dígitos (MySQL 5.6 não tem REGEXP_REPLACE). */
const soDigitos = (c) => `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${c}, ''), '.', ''), '-', ''), '/', ''), '(', ''), ')', ''), ' ', '')`;

function mascararDocumento(d) {
	if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
	if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
	return d;
}
/** Telefone no formato do desktop (máscara (99)9999-99999, até 15 caracteres). */
function mascararTelefone(d) {
	if (d.length === 11) return `(${d.slice(0, 2)})${d.slice(2, 7)}-${d.slice(7)}`;
	if (d.length === 10) return `(${d.slice(0, 2)})${d.slice(2, 6)}-${d.slice(6)}`;
	return d.slice(0, 15);
}
function cpfValido(cpf) {
	if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
	for (const t of [9, 10]) {
		let soma = 0;
		for (let i = 0; i < t; i++) soma += Number(cpf[i]) * (t + 1 - i);
		if (((soma * 10) % 11) % 10 !== Number(cpf[t])) return false;
	}
	return true;
}
function cnpjValido(cnpj) {
	if (!/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
	const calc = (base) => {
		const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
		const resto = base.split('').reduce((s, d, i) => s + Number(d) * pesos[i], 0) % 11;
		return resto < 2 ? 0 : 11 - resto;
	};
	return calc(cnpj.slice(0, 12)) === Number(cnpj[12]) && calc(cnpj.slice(0, 13)) === Number(cnpj[13]);
}

/* ---------- consulta ---------- */

const nomeVend = filtros.nomeVend;
const dataSql = (c) => `DATE_FORMAT(${regras.data(c)}, '%Y-%m-%d')`;
const dataHoraSql = (c) => `DATE_FORMAT(IF(${c} > '1900-01-01', ${c}, NULL), '%Y-%m-%d %H:%i:%s')`;
const CLIENTE_ID = () => `(SELECT MIN(cv.CODIGO) FROM ${PUB()}.cad_clie cv WHERE cv.LIG_ID_LEAD = l.ID_LEAD)`;

const CAMPOS = () => `l.ID_LEAD codigo, TRIM(l.DESCRICAO) nome, UPPER(TRIM(l.TIPO_PESSOA)) tipo_pessoa, TRIM(l.CPF_CNPJ) cpf_cnpj, TRIM(l.EMAIL) email,
	${dataSql('l.DATA_NASCIMENTO')} nascimento, ${filtros.TELEFONE()} telefone,
	NULLIF(l.LIG_ID_EVENTO, 0) evento_id, TRIM(ev.descricao) evento_nome, NULLIF(ev.id_midia, 0) midia_id, TRIM(md.descricao) midia_nome,
	NULLIF(l.LIG_ID_ESTRATEGIA, 0) estrategia_id, TRIM(est.DESCRICAO) estrategia_nome, est.LIG_ID_EMPRESA empresa,
	NULLIF(l.LIG_ID_FASE, 0) fase_id, TRIM(fa.DESCRICAO) fase_nome, COALESCE(fa.COR, 0) fase_cor, IF(${verdadeiro('fa.ENCERRA_ESTRATEGIA')}, 'S', 'N') fase_encerra,
	NULLIF(l.status_lead, 0) situacao_id, TRIM(si.DESCRICAO) situacao_nome, COALESCE(si.COR, 0) situacao_cor,
	UPPER(TRIM(l.PROBABILIDADE)) probabilidade,
	NULLIF(l.lig_id_responsavel, 0) vendedor_id, ${nomeVend('ven')} vendedor_nome,
	NULLIF(l.lig_id_operador, 0) operador_id, ${nomeVend('ope')} operador_nome,
	NULLIF(l.LIG_ID_CAPTADOR, 0) captador_id, ${nomeVend('cap')} captador_nome,
	NULLIF(l.LIG_ID_COLABORADOR, 0) cadastrado_por_id, ${nomeVend('cad')} cadastrado_por_nome,
	NULLIF(l.lig_id_lead, 0) indicado_por_id, TRIM(ind.DESCRICAO) indicado_por_nome,
	${dataSql('l.data_vencimento')} vencimento, ${regras.VENCIDO('l')} vencido, ${regras.CONVERTIDO('l')} convertido, ${CLIENTE_ID()} cliente_id,
	NULLIF(l.LEAD_DUPLICIDADE_ORIGEM_ID, 0) duplicado_de,
	NULLIF(l.USUARIO_RETORNO_ID, 0) retorno_usuario_id, ${nomeVend('ret')} retorno_usuario_nome,
	${dataHoraSql('l.DATA_HORA_RETORNO')} retorno_data_hora, IF(l.RETORNO_CONCLUIDO = 'S', 'S', 'N') retorno_concluido,
	${dataSql('l.DATA_CADASTRO')} data_cadastro, ${dataSql('l.DATA_ALTERACAO')} data_alteracao, ${dataHoraSql('l.data_atribuicao')} data_atribuicao,
	${dataSql('l.DATA_CONVERSAO')} data_conversao, ${dataHoraSql('l.DATA_TERMINO_EFETIVO')} data_termino,
	TRIM(l.CEP) cep, TRIM(l.ENDERECO) endereco, TRIM(l.BAIRRO) bairro, TRIM(l.LOCALIDADE) cidade, UPPER(TRIM(l.UF)) uf, l.OBSERVACAO observacao`;
const ORIGEM = () => `${PRI()}.crm_lead l
	LEFT JOIN ${PRI()}.crm_estrategia est ON est.ID_ESTRATEGIA = l.LIG_ID_ESTRATEGIA
	LEFT JOIN ${PUB()}.cad_status fa ON fa.CODIGO = l.LIG_ID_FASE
	LEFT JOIN ${PUB()}.cad_status si ON si.CODIGO = l.status_lead
	LEFT JOIN ${PRI()}.crm_eventos ev ON ev.id = l.LIG_ID_EVENTO
	LEFT JOIN ${PRI()}.crm_midias md ON md.id = ev.id_midia
	LEFT JOIN ${PUB()}.cad_vend ven ON ven.CODIGO = l.lig_id_responsavel
	LEFT JOIN ${PUB()}.cad_vend ope ON ope.CODIGO = l.lig_id_operador
	LEFT JOIN ${PUB()}.cad_vend cap ON cap.CODIGO = l.LIG_ID_CAPTADOR
	LEFT JOIN ${PUB()}.cad_vend cad ON cad.CODIGO = l.LIG_ID_COLABORADOR
	LEFT JOIN ${PUB()}.cad_vend ret ON ret.CODIGO = l.USUARIO_RETORNO_ID
	LEFT JOIN ${PRI()}.crm_lead ind ON ind.ID_LEAD = l.lig_id_lead`;
const ORDENS = {
	codigo: 'l.ID_LEAD', nome: 'l.DESCRICAO', email: 'l.EMAIL', evento: 'ev.descricao', midia: 'md.descricao', estrategia: 'est.DESCRICAO',
	fase: 'fa.DESCRICAO', situacao: 'si.DESCRICAO', probabilidade: "FIELD(UPPER(TRIM(l.PROBABILIDADE)), 'QUENTE', 'MEDIA', 'FRIA')",
	vendedor: 'vendedor_nome', operador: 'operador_nome', captador: 'captador_nome', vencimento: 'l.data_vencimento',
	proximo_retorno: 'l.DATA_HORA_RETORNO', data_cadastro: 'l.DATA_CADASTRO', convertido: 'convertido',
};
const DATAS_FILTRO = { cadastro: 'l.DATA_CADASTRO', vencimento: 'l.data_vencimento', atribuicao: 'DATE(l.data_atribuicao)', retorno: 'DATE(l.DATA_HORA_RETORNO)' };

const numeros = (v) => [...new Set(String(v ?? '').split(',').map((x) => Number(x) || 0).filter((x) => x > 0))];

// Condições da listagem (filtros da tela, avançado e visibilidade); lança ErroFiltro com filtro avançado inválido
async function condicoes(q, req) {
	const where = ['1 = 1'];
	const repl = {};
	const busca = texto(q.texto);
	if (busca) {
		repl.texto = `%${busca}%`;
		const partes = ['l.DESCRICAO LIKE :texto', 'l.EMAIL LIKE :texto'];
		if (/^\d+$/.test(busca)) { partes.push('l.ID_LEAD = :numero'); repl.numero = Number(busca); }
		const d = digitos(busca);
		if (d.length >= 4) {
			repl.fone = `%${d}%`;
			partes.push(`EXISTS (SELECT 1 FROM ${PRI()}.crm_lead_contato bc WHERE bc.LIG_ID_LEAD = l.ID_LEAD AND ${soDigitos('bc.NUM_TELEFONE')} LIKE :fone)`);
			if (d.length >= 5) partes.push(`${soDigitos('l.CPF_CNPJ')} LIKE :fone`);
		}
		where.push(`(${partes.join(' OR ')})`);
	}
	const listas = { evento: 'l.LIG_ID_EVENTO', midia: 'ev.id_midia', estrategia: 'l.LIG_ID_ESTRATEGIA', fase: 'l.LIG_ID_FASE', situacao: 'l.status_lead' };
	for (const [chave, coluna] of Object.entries(listas)) {
		const lista = numeros(q[chave]);
		if (lista.length) { where.push(`${coluna} IN (:f_${chave})`); repl[`f_${chave}`] = lista; }
	}
	const probabilidades = String(q.probabilidade || '').toUpperCase().split(',').filter((p) => PROBABILIDADE_TEXTO[p]);
	if (probabilidades.length) { where.push('UPPER(TRIM(l.PROBABILIDADE)) IN (:probabilidades)'); repl.probabilidades = probabilidades; }
	const pessoas = [];
	for (const [chave, coluna] of Object.entries({ vendedor: 'l.lig_id_responsavel', operador: 'l.lig_id_operador', captador: 'l.LIG_ID_CAPTADOR' })) {
		const lista = numeros(q[chave]);
		if (lista.length) { pessoas.push(`${coluna} IN (:p_${chave})`); repl[`p_${chave}`] = lista; }
	}
	if (pessoas.length) where.push(q.responsaveis_modo === 'qualquer' ? `(${pessoas.join(' OR ')})` : pessoas.join(' AND '));
	const colunaData = DATAS_FILTRO[q.data_campo] || DATAS_FILTRO.cadastro;
	if (dataValida(q.data_de)) { where.push(`${colunaData} >= :data_de`); repl.data_de = q.data_de; }
	if (dataValida(q.data_ate)) { where.push(`${colunaData} <= :data_ate AND ${colunaData} > '1900-01-01'`); repl.data_ate = q.data_ate; }
	if (q.convertido === 'S' || q.convertido === 'N') where.push(`${regras.CONVERTIDO('l')} = ${q.convertido === 'S' ? 1 : 0}`);
	if (q.vencidos === 'S' || q.vencidos === 'N') where.push(`${regras.VENCIDO('l')} = ${q.vencidos === 'S' ? 1 : 0}`);
	if (q.duplicado === 'S' || q.duplicado === 'N') where.push(`${regras.DUPLICADO('l')} = ${q.duplicado === 'S' ? 1 : 0}`);
	if (sim(q.sem_tarefas) && (await tarefasCrm.disponivel())) {
		where.push(`NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa st WHERE st.CRM_TIPO = 'L' AND st.CRM_ID = l.ID_LEAD AND st.SITUACAO IN ('A', 'E', 'I', 'R'))`);
	}
	if (q.ids) {
		const ids = numeros(q.ids);
		where.push(ids.length ? `l.ID_LEAD IN (${ids.join(',')})` : '1 = 0');
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
		if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
	}
	return { sql: `WHERE ${where.join(' AND ')}${await regras.condicaoVisibilidade(req, 'l')}`, repl };
}

function ordenacao(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENS[pedida.campo]) return `${ORDENS[pedida.campo]} ${direcao}, l.ID_LEAD ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, l.ID_LEAD DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'l.ID_LEAD DESC';
}

const numeroOuNulo = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Linha da listagem: nomes nos campos e os códigos em *_id. */
function paraLinha(r) {
	const extras = Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('col_')));
	return {
		codigo: Number(r.codigo), nome: r.nome || '', email: r.email || '', telefone: r.telefone || '',
		evento: r.evento_nome || '', evento_id: numeroOuNulo(r.evento_id), midia: r.midia_nome || '', midia_id: numeroOuNulo(r.midia_id),
		estrategia: r.estrategia_nome || '', estrategia_id: numeroOuNulo(r.estrategia_id),
		fase: r.fase_nome || '', fase_id: numeroOuNulo(r.fase_id), fase_cor: Number(r.fase_cor) || 0,
		situacao: r.situacao_nome || '', situacao_id: numeroOuNulo(r.situacao_id), situacao_cor: Number(r.situacao_cor) || 0,
		probabilidade: r.probabilidade || '',
		vendedor: r.vendedor_nome || '', vendedor_id: numeroOuNulo(r.vendedor_id), operador: r.operador_nome || '', operador_id: numeroOuNulo(r.operador_id),
		captador: r.captador_nome || '', captador_id: numeroOuNulo(r.captador_id),
		vencimento: r.vencimento || null, vencido: !!Number(r.vencido), convertido: !!Number(r.convertido), cliente_id: numeroOuNulo(r.cliente_id),
		duplicado_de: numeroOuNulo(r.duplicado_de), proximo_retorno: r.retorno_data_hora || null, retorno_concluido: r.retorno_concluido,
		data_cadastro: r.data_cadastro || null, ...extras,
	};
}

/**
 * GET /crm_lead — texto, evento, midia, estrategia, fase, situacao, probabilidade, vendedor, operador, captador,
 * responsaveis_modo (todos|qualquer), data_campo (cadastro|vencimento|atribuicao|retorno) + data_de/data_ate, convertido,
 * vencidos, duplicado (S/N), sem_tarefas (1), ids, avancado, somente_total, colunas, ordem, offset, limit (-1 = todos).
 */
async function index(req, res) {
	if (await semPermissao(req, res, '01')) return;
	const q = req.query || {};
	try {
		const filtro = await condicoes(q, req);
		const [soma] = await consultar(`SELECT COUNT(*) total FROM ${ORIGEM()} ${filtro.sql}`, filtro.repl);
		const total = Number(soma.total);
		if (q.somente_total === '1') return res.json({ total });
		const catalogo = filtros.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtros.permitido(req)).filter((c) => catalogo[c].sql) : [];
		const selecaoExtra = extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('');
		const limit = parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await consultar(`SELECT ${CAMPOS()}${selecaoExtra} FROM ${ORIGEM()} ${filtro.sql} ORDER BY ${ordenacao(q, extras)}${pagina}`, filtro.repl);
		res.json({ total, data: data.map(paraLinha) });
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao listar os leads do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar os leads.' });
	}
}

/** GET /crm_lead/busca — busca leve para os modais (texto, ordem recentes|nome, offset, limit até 50). */
async function busca(req, res) {
	if (await semPermissao(req, res, '01')) return;
	const q = req.query || {};
	try {
		const filtro = await condicoes({ texto: q.texto, ids: q.ids }, req);
		const [soma] = await consultar(`SELECT COUNT(*) total FROM ${ORIGEM()} ${filtro.sql}`, filtro.repl);
		const limite = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 50);
		const ordem = q.ordem === 'nome' || (texto(q.texto) && q.ordem !== 'recentes') ? 'l.DESCRICAO, l.ID_LEAD' : 'l.ID_LEAD DESC';
		const data = await consultar(`SELECT l.ID_LEAD codigo, TRIM(l.DESCRICAO) nome, TRIM(l.EMAIL) email, ${filtros.TELEFONE()} telefone, TRIM(ev.descricao) evento,
				${regras.CONVERTIDO('l')} convertido
			FROM ${ORIGEM()} ${filtro.sql} ORDER BY ${ordem} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, filtro.repl);
		res.json({ total: Number(soma.total), data: data.map((l) => ({ ...l, codigo: Number(l.codigo), convertido: !!Number(l.convertido) })) });
	} catch (erro) {
		console.error('Erro na busca de leads:', erro);
		res.status(500).json({ message: 'Erro ao buscar os leads.' });
	}
}

/* ---------- leitura ---------- */

/** Fases da estratégia, em ordem, com a cor, se podem ser escolhidas à mão e se encerram a estratégia. */
function fasesDa(estrategia, transaction) {
	if (!estrategia) return Promise.resolve([]);
	return consultar(`SELECT f.LIG_ID_FASE codigo, TRIM(st.DESCRICAO) descricao, COALESCE(st.COR, 0) cor, f.PRIORIDADE prioridade,
			IF(UPPER(COALESCE(st.CRM_DEFINIR_FASE_MANUALMENTE, 'True')) = 'FALSE', 0, 1) manual, IF(${verdadeiro('st.ENCERRA_ESTRATEGIA')}, 1, 0) encerra
		FROM ${PRI()}.crm_estrategia_fase f LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = f.LIG_ID_FASE
		WHERE f.LIG_ID_ESTRATEGIA = :estrategia ORDER BY f.PRIORIDADE, f.ID_REGISTRO`, { estrategia: Number(estrategia) }, transaction)
		.then((l) => l.map((f) => ({ codigo: Number(f.codigo), descricao: f.descricao || '', cor: Number(f.cor) || 0, prioridade: Number(f.prioridade) || 0, manual: !!Number(f.manual), encerra: !!Number(f.encerra) })));
}

function contatosDo(id, transaction) {
	return consultar(`SELECT c.ID_CONTATO id, UPPER(TRIM(c.TIPO_CONTATO)) tipo, TRIM(c.NUM_TELEFONE) telefone, TRIM(c.OBSERVACAO) observacao
		FROM ${PRI()}.crm_lead_contato c WHERE c.LIG_ID_LEAD = :id ORDER BY c.ID_CONTATO`, { id }, transaction)
		.then((l) => l.map((c) => ({ ...c, id: Number(c.id), tipo_texto: TIPO_CONTATO_TEXTO[c.tipo] || c.tipo })));
}

function eventosDo(id, transaction) {
	return consultar(`SELECT e.LIG_ID_EVENTO evento, TRIM(ev.descricao) descricao, DATE_FORMAT(e.DATACADASTRO, '%Y-%m-%d %H:%i') data
		FROM ${PRI()}.crm_lead_eventos e LEFT JOIN ${PRI()}.crm_eventos ev ON ev.id = e.LIG_ID_EVENTO
		WHERE e.LIG_ID_LEAD = :id ORDER BY e.DATACADASTRO, e.LIG_ID_EVENTO`, { id }, transaction)
		.then((l) => l.map((e) => ({ ...e, evento: Number(e.evento) })));
}

/** Oportunidades criadas a partir do lead (crm_oportunidade.LEAD_ORIGEM_ID), das empresas liberadas. */
async function oportunidadesDo(req, id, transaction) {
	if (!(await colunasExistentes('crm_oportunidade', ['LEAD_ORIGEM_ID']).catch(() => [])).length) return [];
	const empresa = await filiais.condicao(req, 'oe.LIG_ID_EMPRESA');
	return consultar(`SELECT o.ID_OPORTUNIDADE id, o.DESCRICAO descricao FROM ${PRI()}.crm_oportunidade o
		LEFT JOIN ${PRI()}.crm_estrategia oe ON oe.ID_ESTRATEGIA = o.LIG_ID_ESTRATEGIA
		WHERE o.LEAD_ORIGEM_ID = :id${empresa ? ` AND (oe.ID_ESTRATEGIA IS NULL OR (1 = 1${empresa}))` : ''} ORDER BY o.ID_OPORTUNIDADE`, { id }, transaction)
		.then((l) => l.map((o) => ({ id: Number(o.id), descricao: memo(o.descricao).slice(0, 300) })));
}

/** Cabeçalho do lead visível ao usuário (formato da listagem, com os campos internos) ou null. */
async function lerCabecalho(req, id, transaction) {
	const [r] = await consultar(`SELECT ${CAMPOS()} FROM ${ORIGEM()} WHERE l.ID_LEAD = :id${await regras.condicaoVisibilidade(req, 'l')}`, { id: Number(id) || 0 }, transaction);
	return r || null;
}

/** Cadastro completo (ids nos campos e os nomes em *_nome, como o formulário usa). */
async function lerRegistro(req, id, transaction) {
	const r = await lerCabecalho(req, id, transaction);
	if (!r) return null;
	const codigo = Number(r.codigo);
	const [contatos, eventos, fases, clientes, oportunidades] = await Promise.all([
		contatosDo(codigo, transaction), eventosDo(codigo, transaction), fasesDa(r.estrategia_id, transaction),
		regras.clientesDoLead(codigo, transaction), oportunidadesDo(req, codigo, transaction),
	]);
	const n = numeroOuNulo;
	return {
		codigo, nome: r.nome || '', tipo_pessoa: r.tipo_pessoa || '', cpf_cnpj: r.cpf_cnpj || '', email: r.email || '', nascimento: r.nascimento,
		telefone: r.telefone || '',
		evento: n(r.evento_id), evento_nome: r.evento_nome || '', midia: n(r.midia_id), midia_nome: r.midia_nome || '',
		estrategia: n(r.estrategia_id), estrategia_nome: r.estrategia_nome || '', empresa: n(r.empresa),
		fase: n(r.fase_id), fase_id: n(r.fase_id), fase_nome: r.fase_nome || '', fase_cor: Number(r.fase_cor) || 0, fase_encerra: r.fase_encerra,
		situacao: n(r.situacao_id), situacao_nome: r.situacao_nome || '', situacao_cor: Number(r.situacao_cor) || 0,
		probabilidade: r.probabilidade || 'FRIA',
		vendedor: n(r.vendedor_id), vendedor_nome: r.vendedor_nome || '', operador: n(r.operador_id), operador_nome: r.operador_nome || '',
		captador: n(r.captador_id), captador_nome: r.captador_nome || '', cadastrado_por: n(r.cadastrado_por_id), cadastrado_por_nome: r.cadastrado_por_nome || '',
		indicado_por: r.indicado_por_id ? { id: Number(r.indicado_por_id), nome: r.indicado_por_nome || '' } : null, indicado_por_nome: r.indicado_por_nome || '',
		vencimento: r.vencimento, vencido: !!Number(r.vencido), convertido: !!Number(r.convertido) || clientes.length > 0,
		cliente: clientes[0] || null, clientes, oportunidades, duplicado_de: n(r.duplicado_de),
		retorno: r.retorno_data_hora || r.retorno_usuario_id
			? { usuario: n(r.retorno_usuario_id), usuario_nome: r.retorno_usuario_nome || '', data_hora: r.retorno_data_hora, concluido: r.retorno_concluido }
			: null,
		retorno_usuario: n(r.retorno_usuario_id), retorno_usuario_nome: r.retorno_usuario_nome || '', retorno_data_hora: r.retorno_data_hora,
		proximo_retorno: r.retorno_data_hora, retorno_concluido: r.retorno_concluido,
		data_cadastro: r.data_cadastro, data_alteracao: r.data_alteracao, data_atribuicao: r.data_atribuicao, data_conversao: r.data_conversao,
		data_termino: r.data_termino,
		cep: r.cep || '', endereco: r.endereco || '', bairro: r.bairro || '', cidade: r.cidade || '', uf: r.uf || '', observacao: memo(r.observacao),
		contatos, eventos, fases,
	};
}

// Valores comparados no log de auditoria (rótulos iguais aos da tela)
const comNome = (id, nome) => (id ? `${id} - ${nome || ''}`.trim() : '');
const paraLog = (r) => r && ({
	nome: r.nome, tipo_pessoa: r.tipo_pessoa === 'JURIDICA' ? 'Jurídica' : r.tipo_pessoa === 'FISICA' ? 'Física' : '',
	cpf_cnpj: r.cpf_cnpj, email: r.email, nascimento: dataBr(r.nascimento), evento: r.evento_nome, estrategia: r.estrategia_nome, fase: r.fase_nome,
	situacao: r.situacao_nome, probabilidade: PROBABILIDADE_TEXTO[r.probabilidade] || r.probabilidade || '', vencimento: dataBr(r.vencimento),
	vendedor: comNome(r.vendedor, r.vendedor_nome), operador: comNome(r.operador, r.operador_nome), captador: comNome(r.captador, r.captador_nome),
	indicado_por: r.indicado_por ? comNome(r.indicado_por.id, r.indicado_por.nome) : '', observacao: r.observacao,
	cep: r.cep, endereco: r.endereco, bairro: r.bairro, cidade: r.cidade, uf: r.uf,
	contatos: (r.contatos || []).map((c) => `${TIPO_CONTATO_TEXTO[c.tipo] || c.tipo}: ${c.telefone}${c.observacao ? ` (${c.observacao})` : ''}`).join('; '),
	eventos: (r.eventos || []).map((e) => comNome(e.evento, e.descricao)).join('; '),
	retorno_usuario: comNome(r.retorno_usuario, r.retorno_usuario_nome), retorno_data_hora: dataBr(r.retorno_data_hora),
	retorno_concluido: r.retorno_data_hora ? (r.retorno_concluido === 'S' ? 'Sim' : 'Não') : '',
	duplicado_de: r.duplicado_de ? String(r.duplicado_de) : '', convertido: r.convertido ? 'Sim' : 'Não',
	cliente: r.cliente ? comNome(r.cliente.id, r.cliente.nome) : '',
});
const registrarLog = (req, acao, antes, depois) => auditoria.registrar(req, {
	tabela: 'crm_lead', entidade: 'Lead', rotulos: ROTULOS, registroId: (depois || antes).codigo, acao,
	antes: antes ? paraLog(antes) : undefined, depois: depois ? paraLog(depois) : undefined, descricao: (depois || antes).nome,
});

/** GET /crm_lead/:id */
async function read(req, res) {
	if (await semPermissao(req, res, '01')) return;
	try {
		const registro = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!registro) return res.status(404).json({ message: 'Lead não encontrado (ou não liberado para você: leads de outros colaboradores ou vencidos).' });
		res.json(registro);
	} catch (erro) {
		console.error('Erro ao ler o lead do CRM:', erro);
		res.status(500).json({ message: 'Erro ao carregar o lead.' });
	}
}

/* ---------- notas e histórico (crm_lead_auditoria) ---------- */

function notasDo(id, limite, transaction) {
	return consultar(`SELECT n.ID_AUDITORIA codigo, IF(n.STATUS = '${HISTORICO}' OR n.REGISTRO = 'True', 'S', 'N') automatico, TRIM(n.STATUS) tipo, n.mensagem mensagem,
			DATE_FORMAT(NULLIF(n.DATA_REGISTRO, '0000-00-00'), '%Y-%m-%d') data, TIME_FORMAT(n.HORA_REGISTRO, '%H:%i') hora,
			n.LIG_ID_USUARIO usuario, ${nomeVend('u')} usuario_nome, IF(n.CONTATO_TELEFONICO_EFETUADO = 'S', 'S', 'N') contato_telefonico
		FROM ${PRI()}.crm_lead_auditoria n LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = n.LIG_ID_USUARIO
		WHERE n.LIG_ID_LEAD = :id ORDER BY n.DATA_REGISTRO DESC, n.HORA_REGISTRO DESC, n.ID_AUDITORIA DESC${limite ? ` LIMIT ${Number(limite)}` : ''}`,
	{ id }, transaction).then((l) => l.map((n) => ({
		...n, codigo: Number(n.codigo), mensagem: memo(n.mensagem),
		situacao_nome: n.automatico === 'S' || n.tipo === 'NOTA' ? '' : n.tipo || '',
	})));
}

/** O usuário existe no cadastro de colaboradores? (o histórico do desktop tem o colaborador como autor) */
async function usuarioDoDesktop(req, transaction) {
	const id = Number(req.userId) || 0;
	if (!id) return 0;
	const [u] = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_vend WHERE CODIGO = :id`, { id }, transaction);
	return u ? id : 0;
}

/** Linhas automáticas do histórico (como o InsereHistoricoCRM do desktop), na transação da gravação. */
async function registrarHistorico(leadId, usuario, mensagens, transaction) {
	if (!usuario) return;
	for (const mensagem of mensagens.filter(Boolean)) {
		await executar(`INSERT INTO ${PRI()}.crm_lead_auditoria (LIG_ID_LEAD, LIG_ID_USUARIO, STATUS, mensagem, DATA_REGISTRO, HORA_REGISTRO, CONTATO_TELEFONICO_EFETUADO)
			VALUES (:lead, :usuario, '${HISTORICO}', :mensagem, CURDATE(), CURTIME(), 'N')`, { lead: leadId, usuario, mensagem }, transaction);
	}
}

/** GET /crm_lead/:id/notas — notas e histórico automático, mais recentes primeiro (limite opcional). */
async function notas(req, res) {
	if (await semPermissao(req, res, '01')) return;
	try {
		const lead = await regras.leadVisivel(req, helper.verificarDecodificarPk(req.params.id));
		if (!lead) return res.status(404).json({ message: 'Lead não encontrado.' });
		const limite = Math.min(Math.max(parseInt((req.query || {}).limite, 10) || 0, 0), 1000);
		res.json({ data: await notasDo(lead.id, limite) });
	} catch (erro) {
		console.error('Erro ao ler as notas do lead:', erro);
		res.status(500).json({ message: 'Erro ao carregar as notas do lead.' });
	}
}

/** Situação do lead (cad_status marcado "situação do lead") ou null. */
async function situacaoDoLead(codigo, transaction) {
	const [s] = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PUB()}.cad_status WHERE CODIGO = :codigo AND ${verdadeiro('mostrar_lead')}`,
		{ codigo: Number(codigo) || 0 }, transaction);
	return s ? { codigo: Number(s.codigo), descricao: s.descricao || '' } : null;
}

/**
 * POST /crm_lead/:id/notas — { mensagem (ou texto), situacao (opcional: muda a situação do lead, com histórico),
 * tipo (opcional: Status de "Histórico / observação"), contato_telefonico (S/N) } (191.03).
 */
async function incluirNota(req, res) {
	if (await semPermissao(req, res, '03')) return;
	try {
		const atual = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!atual) return res.status(404).json({ message: 'Lead não encontrado.' });
		const body = req.body || {};
		const problemas = [];
		const mensagem = texto(body.mensagem ?? body.texto);
		if (!mensagem) problemas.push('Escreva o texto da nota.');
		else if (mensagem.length > 20000) problemas.push('A nota deve ter até 20.000 caracteres.');
		let situacao = null;
		if (Number(body.situacao) > 0) {
			situacao = await situacaoDoLead(body.situacao);
			if (!situacao) problemas.push('A situação escolhida não está marcada como "situação do lead" no cadastro de Status.');
		}
		let tipoTexto = '';
		if (Number(body.tipo) > 0) {
			const [t] = await consultar(`SELECT TRIM(DESCRICAO) descricao FROM ${PUB()}.cad_status WHERE CODIGO = :tipo AND ${verdadeiro('MOSTRAR_HISTORICO_OBS')}`, { tipo: Number(body.tipo) });
			if (!t) problemas.push('O tipo escolhido não está marcado como "Histórico / observação" no cadastro de Status.');
			else tipoTexto = t.descricao || '';
		}
		if (problemas.length) return responder422(res, problemas);
		const usuario = await usuarioDoDesktop(req);
		if (!usuario) return responder422(res, ['Seu usuário não está no cadastro de colaboradores: a nota precisa de um colaborador como autor.']);

		const mudouSituacao = situacao && situacao.codigo !== Number(atual.situacao);
		const id = await principal.transaction(async (transaction) => {
			const [novo] = await principal.query(`INSERT INTO ${PRI()}.crm_lead_auditoria (LIG_ID_LEAD, LIG_ID_USUARIO, REGISTRO, STATUS, mensagem, DATA_REGISTRO, HORA_REGISTRO, CONTATO_TELEFONICO_EFETUADO)
				VALUES (:lead, :usuario, 'False', :status, :mensagem, CURDATE(), CURTIME(), :contato)`,
			{ replacements: { lead: atual.codigo, usuario, status: (tipoTexto || (situacao && situacao.descricao) || 'NOTA').slice(0, 30), mensagem, contato: sim(body.contato_telefonico) ? 'S' : 'N' }, type: QueryTypes.INSERT, transaction });
			if (mudouSituacao) {
				await executar(`UPDATE ${PRI()}.crm_lead SET status_lead = :situacao, DATA_ALTERACAO = CURDATE() WHERE ID_LEAD = :lead`, { situacao: situacao.codigo, lead: atual.codigo }, transaction);
				await registrarHistorico(atual.codigo, usuario, [`Alterada a situação do lead para: ${situacao.descricao}`], transaction);
			}
			return novo;
		});
		const depois = mudouSituacao ? await lerRegistro(req, atual.codigo) : atual;
		await auditoria.registrar(req, {
			tabela: 'crm_lead', entidade: 'Lead', rotulos: ROTULOS, registroId: atual.codigo, acao: 'A',
			antes: { nota: '', ...(mudouSituacao ? { situacao: atual.situacao_nome } : {}) },
			depois: { nota: mensagem.slice(0, 500), ...(mudouSituacao ? { situacao: depois.situacao_nome } : {}) }, descricao: atual.nome,
		});
		res.status(201).json({ codigo: id, data: await notasDo(atual.codigo, 0) });
	} catch (erro) {
		console.error('Erro ao incluir a nota do lead:', erro);
		res.status(500).json({ message: 'Erro ao incluir a nota.' });
	}
}

/* ---------- fase (serviço único) ---------- */

/**
 * Efeito da fase (AtualizarFaseAtual do desktop, corrigido): entrar numa fase que encerra a estratégia grava o término
 * efetivo e a situação "ao encerrar a estratégia" dos parâmetros do CRM da empresa; voltar para uma fase aberta limpa o
 * término. Devolve { colunas, mensagens } (mensagens do histórico).
 */
async function efeitoDaFase({ atual, fase, fases, empresa, transaction }) {
	const colunas = {};
	const mensagens = [];
	const info = (fases || []).find((f) => f.codigo === Number(fase));
	if (!info) return { colunas, mensagens };
	if (!atual || Number(atual.fase) !== info.codigo) mensagens.push(`Alterada a fase do lead para: ${info.descricao}`);
	if (info.encerra) {
		if (!atual || !atual.data_termino) colunas.DATA_TERMINO_EFETIVO = agora();
		const p = await regras.parametrosCrm(await regras.empresaDoLead(empresa), transaction);
		if (p.situacao_encerra && (!atual || Number(atual.situacao) !== p.situacao_encerra)) {
			colunas.status_lead = p.situacao_encerra;
			const s = await situacaoDoLead(p.situacao_encerra, transaction);
			mensagens.push(`Alterada a situação do lead para: ${s ? s.descricao : p.situacao_encerra}`);
		}
	} else if (atual && atual.data_termino) colunas.DATA_TERMINO_EFETIVO = '0000-00-00 00:00:00';
	return { colunas, mensagens };
}

/**
 * Confere se o usuário pode levar o lead para a fase (decisão 8). Devolve null ou { status, message }:
 * 409 convertido; 403 quem não é o vendedor nem o operador (lead com um deles) e não é supervisor; 422 fase fora da
 * estratégia ou marcada para não ser escolhida à mão (Status sem "Definir fase manualmente").
 */
async function conferirFase(req, atual, fase, fases) {
	if (atual.convertido) return { status: 409, message: 'O lead já foi convertido em cliente: a fase não muda mais.' };
	if (!(await regras.podeTrocarFase(req, atual))) {
		return { status: 403, message: 'Só o vendedor ou o operador do lead (ou um supervisor) muda a fase dele. Lead sem vendedor e sem operador: qualquer um com a permissão de alterar leads.' };
	}
	const info = fases.find((f) => f.codigo === Number(fase));
	if (!info) return { status: 422, message: 'A fase escolhida não faz parte da estratégia do lead.' };
	if (!info.manual) return { status: 422, message: `A fase "${info.descricao}" não pode ser escolhida à mão (no cadastro de Status ela está sem "Definir fase manualmente").` };
	return null;
}

/** PUT /crm_lead/:id/fase — { fase } (191.03 e as regras de conferirFase). */
async function mudarFase(req, res) {
	if (await semPermissao(req, res, '03')) return;
	try {
		const atual = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!atual) return res.status(404).json({ message: 'Lead não encontrado.' });
		if (!atual.estrategia) return responder422(res, ['O lead não tem estratégia: escolha a estratégia no cadastro.']);
		const fase = Number((req.body || {}).fase) || 0;
		if (fase && fase === Number(atual.fase)) return res.json(atual);
		const negado = await conferirFase(req, atual, fase, atual.fases);
		if (negado) return negado.status === 422 ? responder422(res, [negado.message]) : res.status(negado.status).json({ message: negado.message });
		const usuario = await usuarioDoDesktop(req);
		await principal.transaction(async (transaction) => {
			const efeito = await efeitoDaFase({ atual, fase, fases: atual.fases, empresa: atual.empresa, transaction });
			const colunas = { LIG_ID_FASE: fase, ...efeito.colunas };
			await executar(`UPDATE ${PRI()}.crm_lead SET ${Object.keys(colunas).map((n) => `${n} = :${n}`).concat('DATA_ALTERACAO = CURDATE()').join(', ')} WHERE ID_LEAD = :id_lead`,
				{ ...colunas, id_lead: atual.codigo }, transaction);
			await registrarHistorico(atual.codigo, usuario, efeito.mensagens, transaction);
		});
		const depois = await lerRegistro(req, atual.codigo);
		await registrarLog(req, 'A', atual, depois);
		res.json(depois);
	} catch (erro) {
		console.error('Erro ao mudar a fase do lead:', erro);
		res.status(500).json({ message: 'Erro ao mudar a fase do lead.' });
	}
}

/* ---------- retorno ---------- */

const dataHoraValida = (v) => /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(String(v || '')) && String(v) > '1900-01-01' && !Number.isNaN(Date.parse(String(v).replace(' ', 'T')));

/** Colaborador existente (e ativo, se `ativo`): { codigo, nome } ou null. */
async function colaborador(codigo, transaction) {
	const [v] = await consultar(`SELECT CODIGO codigo, ${nomeVend('v')} nome, IF(COALESCE(ATIVO, 'S') = 'N', 'N', 'S') ativo FROM ${PUB()}.cad_vend v WHERE CODIGO = :codigo`,
		{ codigo: Number(codigo) || 0 }, transaction);
	return v ? { codigo: Number(v.codigo), nome: v.nome || '', ativo: v.ativo } : null;
}

/** PUT /crm_lead/:id/retorno — { usuario, data_hora (AAAA-MM-DD HH:MM[:SS]), concluido (S/N) } (191.16). */
async function retorno(req, res) {
	if (await semPermissao(req, res, 16)) return;
	try {
		const atual = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!atual) return res.status(404).json({ message: 'Lead não encontrado.' });
		const body = req.body || {};
		const problemas = [];
		const resp = Number(body.usuario) ? await colaborador(body.usuario) : null;
		if (!Number(body.usuario)) problemas.push('Escolha o responsável pelo retorno.');
		else if (!resp) problemas.push(`O colaborador ${body.usuario} não existe.`);
		else if (resp.ativo === 'N' && resp.codigo !== Number(atual.retorno_usuario)) problemas.push(`O colaborador ${resp.codigo} está inativo.`);
		let dataHora = texto(body.data_hora).replace('T', ' ');
		if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(dataHora)) dataHora += ':00';
		if (!dataHoraValida(dataHora)) problemas.push('Informe a data e a hora do retorno.');
		if (problemas.length) return responder422(res, problemas);
		const concluido = sim(body.concluido) ? 'S' : 'N';
		const usuario = await usuarioDoDesktop(req);
		await principal.transaction(async (transaction) => {
			await executar(`UPDATE ${PRI()}.crm_lead SET USUARIO_RETORNO_ID = :resp, DATA_HORA_RETORNO = :data, RETORNO_CONCLUIDO = :concluido, DATA_ALTERACAO = CURDATE() WHERE ID_LEAD = :id`,
				{ resp: resp.codigo, data: dataHora, concluido, id: atual.codigo }, transaction);
			const mudouAgenda = resp.codigo !== Number(atual.retorno_usuario) || dataHora !== atual.retorno_data_hora;
			const mensagens = [];
			if (mudouAgenda) mensagens.push(`Agendamento de retorno: usuário responsável: ${resp.codigo} - ${resp.nome}; data do retorno: ${dataBr(dataHora)}`);
			if (concluido !== atual.retorno_concluido) mensagens.push(concluido === 'S' ? `Retorno de ${dataBr(dataHora)} concluído` : `Retorno de ${dataBr(dataHora)} reaberto`);
			await registrarHistorico(atual.codigo, usuario, mensagens, transaction);
		});
		const depois = await lerRegistro(req, atual.codigo);
		await registrarLog(req, 'A', atual, depois);
		res.json(depois);
	} catch (erro) {
		console.error('Erro ao gravar o retorno do lead:', erro);
		res.status(500).json({ message: 'Erro ao gravar o retorno do lead.' });
	}
}

/* ---------- atribuição em lote ---------- */

/** Estratégia ativa de empresa liberada: { codigo, empresa, descricao } ou o problema (texto). */
async function estrategiaValida(req, codigo, transaction) {
	const [e] = await consultar(`SELECT ID_ESTRATEGIA id, LIG_ID_EMPRESA empresa, TRIM(DESCRICAO) descricao, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo
		FROM ${PRI()}.crm_estrategia WHERE ID_ESTRATEGIA = :codigo`, { codigo: Number(codigo) || 0 }, transaction);
	if (!e) return `A estratégia ${codigo} não existe.`;
	if (Number(e.empresa) && !(await filiais.liberada(req, Number(e.empresa)))) return `A estratégia ${codigo} é da empresa ${e.empresa}, que não está liberada para você.`;
	if (e.ativo !== 'S') return `A estratégia ${codigo} está inativa.`;
	return { codigo: Number(e.id), empresa: Number(e.empresa) || null, descricao: e.descricao || '' };
}

/**
 * PUT /crm_lead/atribuir — { ids, tipo: 'vendedor' | 'operador_captador', vendedor, operador, captador, estrategia,
 * fase, probabilidade, vencimento } (191.13). Campos vazios mantêm o que está no lead. Vendedor: grava a data da
 * atribuição e a situação padrão do vendedor (parâmetros do CRM); estratégia trocada sem fase vai para a fase do
 * vendedor (parâmetro) ou a primeira. Tudo ou nada: 404 com algum lead fora da visibilidade, 409 com convertido cuja
 * fase mudaria, 422 com os problemas.
 */
async function atribuir(req, res) {
	if (await semPermissao(req, res, 13)) return;
	try {
		const body = req.body || {};
		const ids = numeros(Array.isArray(body.ids) ? body.ids.join(',') : body.ids);
		const tipo = body.tipo === 'operador_captador' ? 'operador_captador' : body.tipo === 'vendedor' ? 'vendedor' : '';
		const problemas = [];
		if (!ids.length) problemas.push('Escolha os leads.');
		else if (ids.length > LIMITE_LOTE) problemas.push(`Escolha até ${LIMITE_LOTE} leads por vez.`);
		if (!tipo) problemas.push('Informe o tipo da atribuição: vendedor ou operador/captador.');
		const pessoas = {};
		const pessoa = async (campo, rotulo) => {
			if (!Number(body[campo])) return;
			const v = await colaborador(body[campo]);
			if (!v) problemas.push(`O ${rotulo} ${body[campo]} não existe.`);
			else if (v.ativo === 'N') problemas.push(`O ${rotulo} ${v.codigo} está inativo.`);
			else pessoas[campo] = v;
		};
		if (tipo === 'vendedor') {
			if (!Number(body.vendedor)) problemas.push('Escolha o vendedor.');
			await pessoa('vendedor', 'vendedor');
		} else if (tipo === 'operador_captador') {
			if (!Number(body.operador) && !Number(body.captador)) problemas.push('Escolha o operador, o captador ou os dois.');
			await pessoa('operador', 'operador');
			await pessoa('captador', 'captador');
		}
		let estrategia = null;
		if (Number(body.estrategia)) {
			const e = await estrategiaValida(req, body.estrategia);
			if (typeof e === 'string') problemas.push(e); else estrategia = e;
		}
		const probabilidade = texto(body.probabilidade).toUpperCase();
		if (probabilidade && !PROBABILIDADE_TEXTO[probabilidade]) problemas.push('Escolha a probabilidade: Quente, Média ou Fria.');
		const vencimento = texto(body.vencimento);
		if (vencimento && !dataValida(vencimento)) problemas.push('Informe uma data de vencimento válida.');
		if (problemas.length) return responder422(res, problemas);

		const leads = [];
		const faltam = [];
		for (const id of ids) {
			const r = await lerRegistro(req, id);
			if (r) leads.push(r); else faltam.push(id);
		}
		if (faltam.length) return res.status(404).json({ message: `Nenhum lead foi alterado: ${faltam.length === 1 ? 'o lead' : 'os leads'} ${faltam.join(', ')} não ${faltam.length === 1 ? 'foi encontrado ou não está liberado' : 'foram encontrados ou não estão liberados'} para você.`, erros: faltam.map(String) });

		// Plano de cada lead: estratégia/fase resultantes e o efeito
		const pedidaFase = Number(body.fase) || 0;
		const fasesPorEstrategia = new Map();
		const fasesDe = async (e) => { if (!fasesPorEstrategia.has(e)) fasesPorEstrategia.set(e, await fasesDa(e)); return fasesPorEstrategia.get(e); };
		const planos = [];
		const convertidos = [];
		for (const l of leads) {
			const est = estrategia ? estrategia.codigo : Number(l.estrategia) || 0;
			const empresa = estrategia ? estrategia.empresa : l.empresa;
			const params = await regras.parametrosCrm(await regras.empresaDoLead(empresa));
			const fases = await fasesDe(est);
			let fase = null;
			if (pedidaFase) {
				if (!fases.some((f) => f.codigo === pedidaFase)) { problemas.push(`Lead ${l.codigo} - ${l.nome}: a fase escolhida não faz parte da estratégia ${est ? `"${(estrategia && estrategia.descricao) || l.estrategia_nome}"` : 'do lead (sem estratégia)'}.`); continue; }
				fase = pedidaFase;
			} else if (estrategia && estrategia.codigo !== Number(l.estrategia)) {
				if (!fases.length) { problemas.push(`A estratégia "${estrategia.descricao}" não tem fases.`); continue; }
				fase = params.fase_vendedor && fases.some((f) => f.codigo === params.fase_vendedor) ? params.fase_vendedor : fases[0].codigo;
			}
			if (fase && fase !== Number(l.fase) && l.convertido) convertidos.push(`${l.codigo} - ${l.nome}`);
			planos.push({ lead: l, estrategia: est, empresa, fases, fase: fase && fase !== Number(l.fase) ? fase : null, params });
		}
		if (problemas.length) return responder422(res, [...new Set(problemas)]);
		if (convertidos.length) {
			return res.status(409).json({ message: `Nenhum lead foi alterado: a fase não muda em lead já convertido em cliente. Desmarque ou não escolha a fase/estratégia:<br>${convertidos.join('<br>')}`, erros: convertidos });
		}

		const usuario = await usuarioDoDesktop(req);
		await principal.transaction(async (transaction) => {
			for (const p of planos) {
				const l = p.lead;
				const colunas = {};
				const mensagens = [];
				if (tipo === 'vendedor') {
					colunas.lig_id_responsavel = pessoas.vendedor.codigo;
					colunas.data_atribuicao = agora();
					if (p.params.situacao_vendedor) colunas.status_lead = p.params.situacao_vendedor;
				} else {
					if (pessoas.operador) colunas.lig_id_operador = pessoas.operador.codigo;
					if (pessoas.captador) colunas.LIG_ID_CAPTADOR = pessoas.captador.codigo;
				}
				if (estrategia && estrategia.codigo !== Number(l.estrategia)) colunas.LIG_ID_ESTRATEGIA = estrategia.codigo;
				if (p.fase) {
					colunas.LIG_ID_FASE = p.fase;
					const efeito = await efeitoDaFase({ atual: l, fase: p.fase, fases: p.fases, empresa: p.empresa, transaction });
					Object.assign(colunas, efeito.colunas);
				}
				if (probabilidade) colunas.PROBABILIDADE = probabilidade;
				if (vencimento) colunas.data_vencimento = vencimento;
				// Histórico como o desktop (ATRIBUIDO VENDEDOR / OPERADOR / CAPTADOR), com os nomes
				const faseNome = p.fase ? (p.fases.find((f) => f.codigo === p.fase) || {}).descricao : '';
				if (tipo === 'vendedor') {
					const situacao = colunas.status_lead ? await situacaoDoLead(colunas.status_lead, transaction) : null;
					mensagens.push(`Atribuído o vendedor: ${pessoas.vendedor.codigo} - ${pessoas.vendedor.nome}${faseNome ? `; fase: ${faseNome}` : ''}${situacao ? `; situação: ${situacao.descricao}` : ''}`);
				} else {
					if (pessoas.operador) mensagens.push(`Atribuído o operador: ${pessoas.operador.codigo} - ${pessoas.operador.nome}`);
					if (pessoas.captador) mensagens.push(`Atribuído o captador: ${pessoas.captador.codigo} - ${pessoas.captador.nome}`);
					if (faseNome) mensagens.push(`Alterada a fase do lead para: ${faseNome}`);
				}
				await executar(`UPDATE ${PRI()}.crm_lead SET ${Object.keys(colunas).map((n) => `${n} = :${n}`).concat('DATA_ALTERACAO = CURDATE()').join(', ')} WHERE ID_LEAD = :id_lead`,
					{ ...colunas, id_lead: l.codigo }, transaction);
				await registrarHistorico(l.codigo, usuario, mensagens, transaction);
			}
		});
		for (const p of planos) await registrarLog(req, 'A', p.lead, await lerRegistro(req, p.lead.codigo) || p.lead);
		res.json({ message: planos.length === 1 ? 'Lead atualizado.' : `${planos.length} leads atualizados.`, quantidade: planos.length });
	} catch (erro) {
		console.error('Erro ao atribuir os leads:', erro);
		res.status(500).json({ message: 'Erro ao atribuir os leads.' });
	}
}

/* ---------- duplicidade e clientes parecidos ---------- */

/**
 * Leads parecidos (decisão 17): mesmo e-mail (sem diferenciar maiúsculas), mesmo CPF/CNPJ (dígitos) ou algum
 * telefone igual (dígitos). Devolve { data (os visíveis ao usuário), outros (quantos ele não vê) }.
 */
async function procurarParecidos(req, { email, documento, telefones, ignorar }) {
	const partes = [];
	const repl = { ignorar: Number(ignorar) || 0 };
	const mail = texto(email).toLowerCase();
	if (/@/.test(mail)) { partes.push('LOWER(TRIM(l.EMAIL)) = :email'); repl.email = mail; }
	const doc = digitos(documento);
	if (doc.length === 11 || doc.length === 14) { partes.push(`${soDigitos('l.CPF_CNPJ')} = :documento`); repl.documento = doc; }
	const fones = [...new Set((telefones || []).map(digitos).filter((d) => d.length >= 8))].slice(0, 20);
	if (fones.length) {
		partes.push(`EXISTS (SELECT 1 FROM ${PRI()}.crm_lead_contato pc WHERE pc.LIG_ID_LEAD = l.ID_LEAD AND ${soDigitos('pc.NUM_TELEFONE')} IN (:fones))`);
		repl.fones = fones;
	}
	if (!partes.length) return { data: [], outros: 0 };
	const base = `FROM ${PRI()}.crm_lead l LEFT JOIN ${PRI()}.crm_eventos ev ON ev.id = l.LIG_ID_EVENTO WHERE l.ID_LEAD <> :ignorar AND (${partes.join(' OR ')})`;
	const visiveis = await regras.condicaoVisibilidade(req, 'l');
	const [todos] = await consultar(`SELECT COUNT(*) qtd ${base}`, repl);
	const linhas = await consultar(`SELECT l.ID_LEAD codigo, TRIM(l.DESCRICAO) nome, TRIM(l.EMAIL) email, ${filtros.TELEFONE()} telefone, TRIM(ev.descricao) evento,
			${soDigitos('l.CPF_CNPJ')} doc, ${regras.CONVERTIDO('l')} convertido,
			(SELECT GROUP_CONCAT(${soDigitos('pc.NUM_TELEFONE')}) FROM ${PRI()}.crm_lead_contato pc WHERE pc.LIG_ID_LEAD = l.ID_LEAD) fones
		${base}${visiveis} ORDER BY l.ID_LEAD DESC LIMIT 20`, repl);
	const data = linhas.map((l) => {
		const motivos = [];
		if (repl.email && String(l.email || '').toLowerCase() === repl.email) motivos.push('mesmo e-mail');
		if (repl.documento && l.doc === repl.documento) motivos.push('mesmo CPF/CNPJ');
		if (fones.length && String(l.fones || '').split(',').some((f) => fones.includes(f))) motivos.push('mesmo telefone');
		return { codigo: Number(l.codigo), nome: l.nome || '', email: l.email || '', telefone: l.telefone || '', evento: l.evento || '', convertido: !!Number(l.convertido), motivo: motivos.join(', ') };
	});
	const [vistos] = visiveis ? await consultar(`SELECT COUNT(*) qtd ${base}${visiveis}`, repl) : [todos];
	return { data, outros: Math.max(Number(todos.qtd) - Number(vistos.qtd), 0) };
}

/** POST /crm_lead/duplicidade — { nome, email, cpf_cnpj, telefones: [], ignorar } → { data, outros }. */
async function duplicidade(req, res) {
	if (await semPermissao(req, res, '01')) return;
	try {
		const b = req.body || {};
		const telefones = Array.isArray(b.telefones) ? b.telefones : [];
		res.json(await procurarParecidos(req, { email: b.email, documento: b.cpf_cnpj, telefones, ignorar: b.ignorar }));
	} catch (erro) {
		console.error('Erro ao procurar leads parecidos:', erro);
		res.status(500).json({ message: 'Erro ao procurar leads parecidos.' });
	}
}

/** GET /crm_lead/:id/parecidos — o mesmo critério a partir do lead. */
async function parecidos(req, res) {
	if (await semPermissao(req, res, '01')) return;
	try {
		const r = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!r) return res.status(404).json({ message: 'Lead não encontrado.' });
		res.json(await procurarParecidos(req, { email: r.email, documento: r.cpf_cnpj, telefones: r.contatos.map((c) => c.telefone), ignorar: r.codigo }));
	} catch (erro) {
		console.error('Erro ao procurar leads parecidos:', erro);
		res.status(500).json({ message: 'Erro ao procurar leads parecidos.' });
	}
}

/** Clientes com o mesmo CPF/CNPJ, e-mail ou telefone (dígitos) do lead. */
async function procurarClientes(r) {
	const partes = [];
	const repl = {};
	const mail = texto(r.email).toLowerCase();
	if (/@/.test(mail)) { partes.push('LOWER(TRIM(c.EMAIL)) = :email'); repl.email = mail; }
	const doc = digitos(r.cpf_cnpj);
	if (doc.length === 11 || doc.length === 14) { partes.push(`${soDigitos('c.CPF')} = :documento`); repl.documento = doc; }
	const fones = [...new Set((r.contatos || []).map((c) => digitos(c.telefone)).filter((d) => d.length >= 8))];
	if (fones.length) {
		partes.push(`(${['c.TELEFONE_COM', 'c.TELEFONE_RES', 'c.CELULAR'].map((col) => `${soDigitos(col)} IN (:fones)`).join(' OR ')})`);
		repl.fones = fones;
	}
	if (!partes.length) return [];
	const linhas = await consultar(`SELECT c.CODIGO codigo, TRIM(c.NOME) nome, TRIM(c.APELIDO) apelido, TRIM(c.CPF) cpf_cnpj, TRIM(c.CIDADE) cidade, TRIM(c.ESTADO) uf,
			TRIM(c.TELEFONE_COM) telefone, TRIM(c.CELULAR) celular, TRIM(c.EMAIL) email, IF(COALESCE(c.ATIVO, 'S') = 'N', 'N', 'S') ativo, NULLIF(c.LIG_ID_LEAD, 0) lead,
			${soDigitos('c.CPF')} doc, ${soDigitos('c.TELEFONE_COM')} f1, ${soDigitos('c.TELEFONE_RES')} f2, ${soDigitos('c.CELULAR')} f3
		FROM ${PUB()}.cad_clie c WHERE ${partes.join(' OR ')} ORDER BY COALESCE(c.ATIVO, 'S') = 'N', c.NOME LIMIT 20`, repl);
	return linhas.map(({ doc: d, f1, f2, f3, ...c }) => {
		const motivos = [];
		if (repl.documento && d === repl.documento) motivos.push('mesmo CPF/CNPJ');
		if (repl.email && String(c.email || '').toLowerCase() === repl.email) motivos.push('mesmo e-mail');
		if (fones.length && [f1, f2, f3].some((f) => fones.includes(f))) motivos.push('mesmo telefone');
		return { ...c, codigo: Number(c.codigo), lead: c.lead ? Number(c.lead) : null, motivo: motivos.join(', ') };
	});
}

/** GET /crm_lead/:id/clientes_parecidos — clientes com o mesmo CPF/CNPJ, e-mail ou telefone do lead. */
async function clientesParecidos(req, res) {
	if (await semPermissao(req, res, '01')) return;
	try {
		const r = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!r) return res.status(404).json({ message: 'Lead não encontrado.' });
		res.json({ data: await procurarClientes(r) });
	} catch (erro) {
		console.error('Erro ao procurar clientes parecidos com o lead:', erro);
		res.status(500).json({ message: 'Erro ao procurar os clientes parecidos.' });
	}
}

/* ---------- conversão ---------- */

/**
 * Liga o cliente ao lead e marca o lead convertido (SITUACAO 'True', DATA_CONVERSAO), na transação de quem chama
 * (conversão com cliente existente e cadastro de cliente a partir do lead). Grava o histórico.
 */
async function marcarConvertido(req, leadId, cliente, transaction) {
	await executar(`UPDATE ${PUB()}.cad_clie SET LIG_ID_LEAD = :lead WHERE CODIGO = :cliente`, { lead: leadId, cliente: cliente.codigo }, transaction);
	await executar(`UPDATE ${PRI()}.crm_lead SET SITUACAO = 'True', DATA_CONVERSAO = CURDATE(), DATA_ALTERACAO = CURDATE() WHERE ID_LEAD = :lead`, { lead: leadId }, transaction);
	await registrarHistorico(leadId, await usuarioDoDesktop(req, transaction), [`Lead convertido no cliente: ${cliente.codigo} - ${cliente.nome || ''}`.trim()], transaction);
}

/**
 * Confere se o lead pode ser convertido no cliente: null ou { status, message }. 404 lead fora da visibilidade, 409
 * lead já convertido, 409 cliente ligado a outro lead que existe, 422 cliente inexistente.
 */
async function conferirConversao(req, leadId, clienteId, transaction) {
	const lead = await regras.leadVisivel(req, leadId, transaction);
	if (!lead) return { status: 404, message: 'Lead não encontrado.' };
	const situacao = await regras.conversao(lead.id, transaction);
	if (situacao.convertido) {
		const c = situacao.clientes[0];
		return { status: 409, message: `O lead ${lead.id} já foi convertido em cliente${c ? ` (${c.id} - ${c.nome})` : ''}.` };
	}
	if (clienteId === undefined) return { lead };
	const [c] = await consultar(`SELECT c.CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME)) nome, NULLIF(c.LIG_ID_LEAD, 0) lead,
			(SELECT ID_LEAD FROM ${PRI()}.crm_lead x WHERE x.ID_LEAD = c.LIG_ID_LEAD) lead_existe
		FROM ${PUB()}.cad_clie c WHERE c.CODIGO = :cliente`, { cliente: Number(clienteId) || 0 }, transaction);
	if (!c) return { status: 422, message: `O cliente ${clienteId} não existe.` };
	if (c.lead_existe && Number(c.lead) !== lead.id) return { status: 409, message: `O cliente ${c.codigo} - ${c.nome} já está ligado ao lead ${c.lead}.` };
	return { lead, cliente: { codigo: Number(c.codigo), nome: c.nome || '' } };
}

/** POST /crm_lead/:id/converter — { cliente }: usa um cliente existente (191.07). Devolve o lead. */
async function converter(req, res) {
	if (await semPermissao(req, res, '07')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const cliente = Number((req.body || {}).cliente) || 0;
		if (!cliente) return responder422(res, ['Escolha o cliente.']);
		const antes = await lerRegistro(req, id);
		if (!antes) return res.status(404).json({ message: 'Lead não encontrado.' });
		let negado = null;
		await principal.transaction(async (transaction) => {
			const conferido = await conferirConversao(req, id, cliente, transaction);
			if (conferido.status) { negado = conferido; return; }
			await marcarConvertido(req, id, conferido.cliente, transaction);
		});
		if (negado) return negado.status === 422 ? responder422(res, [negado.message]) : res.status(negado.status).json({ message: negado.message });
		const depois = await lerRegistro(req, id);
		await registrarLog(req, 'A', antes, depois);
		res.json(depois);
	} catch (erro) {
		console.error('Erro ao converter o lead:', erro);
		res.status(500).json({ message: 'Erro ao converter o lead em cliente.' });
	}
}

/* ---------- cadastro ---------- */

/**
 * Valida o corpo. Na alteração só entram os campos enviados. Devolve { colunas, problemas, negado (403), conflito (409),
 * contatos, eventos, fases, empresa, faseMudou }.
 */
async function montar(req, body, atual) {
	const criando = !atual;
	const colunas = {};
	const problemas = [];
	let negado = null;
	let conflito = null;
	const veio = (campo) => body[campo] !== undefined;
	const ativo = async (campo, rotulo, coluna) => {
		if (!(criando || veio(campo))) return;
		const pedido = Number(body[campo]) || 0;
		const antes = atual ? Number(atual[campo]) || 0 : 0;
		if (pedido === antes) return;
		if (pedido) {
			const v = await colaborador(pedido);
			if (!v) { problemas.push(`O ${rotulo} ${pedido} não existe.`); return; }
			if (v.ativo === 'N') { problemas.push(`O ${rotulo} ${pedido} está inativo.`); return; }
		}
		colunas[coluna] = pedido || null;
	};

	if (criando || veio('nome')) {
		const nome = texto(body.nome);
		if (!nome) problemas.push('Informe o nome do lead.');
		else if (nome.length > 100) problemas.push('O nome deve ter até 100 caracteres.');
		else colunas.DESCRICAO = nome;
	}
	let tipoPessoa = atual ? atual.tipo_pessoa : '';
	if (criando || veio('tipo_pessoa')) {
		const t = texto(body.tipo_pessoa).toUpperCase();
		tipoPessoa = /^J/.test(t) ? 'JURIDICA' : /^F/.test(t) ? 'FISICA' : '';
		if (t && !tipoPessoa) problemas.push('Tipo de pessoa inválido: use Física ou Jurídica.');
		else colunas.TIPO_PESSOA = tipoPessoa || null;
	}
	if (criando || veio('cpf_cnpj')) {
		const d = digitos(body.cpf_cnpj);
		if (!d) colunas.CPF_CNPJ = null;
		else if (d.length === 11 ? !cpfValido(d) : d.length === 14 ? !cnpjValido(d) : true) problemas.push('CPF/CNPJ inválido.');
		else if ((tipoPessoa === 'FISICA' && d.length !== 11) || (tipoPessoa === 'JURIDICA' && d.length !== 14)) problemas.push(tipoPessoa === 'FISICA' ? 'Pessoa física: informe um CPF.' : 'Pessoa jurídica: informe um CNPJ.');
		else colunas.CPF_CNPJ = mascararDocumento(d);
	}
	if (criando || veio('email')) {
		const e = texto(body.email);
		if (e && (e.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) problemas.push('E-mail inválido.');
		else colunas.EMAIL = e || null;
	}
	if (criando || veio('nascimento')) {
		const n = texto(body.nascimento);
		if (n && (!dataValida(n) || n > hoje())) problemas.push('Data de nascimento inválida.');
		else colunas.DATA_NASCIMENTO = n || null;
	}

	// Evento (ativo, obrigatório)
	if (criando || veio('evento')) {
		const evento = Number(body.evento) || 0;
		if (!evento) problemas.push('Escolha o evento.');
		else if (!atual || evento !== Number(atual.evento)) {
			const [ev] = await consultar(`SELECT id, COALESCE(ativo, 1) ativo FROM ${PRI()}.crm_eventos WHERE id = :evento`, { evento });
			if (!ev) problemas.push(`O evento ${evento} não existe.`);
			else if (Number(ev.ativo) === 0) problemas.push(`O evento ${evento} está inativo.`);
			else colunas.LIG_ID_EVENTO = evento;
		}
	}

	// Estratégia (ativa, de empresa liberada) e fase (obrigatória, da estratégia)
	let estrategia = atual ? Number(atual.estrategia) || 0 : 0;
	let empresa = atual ? atual.empresa : null;
	if (criando || veio('estrategia')) {
		const pedido = Number(body.estrategia) || 0;
		if (!pedido) problemas.push('Escolha a estratégia.');
		else if (pedido !== estrategia) {
			const e = await estrategiaValida(req, pedido);
			if (typeof e === 'string') problemas.push(e);
			else { estrategia = e.codigo; empresa = e.empresa; colunas.LIG_ID_ESTRATEGIA = e.codigo; }
		}
	}
	const fases = estrategia ? await fasesDa(estrategia) : [];
	let faseMudou = false;
	if (estrategia) {
		const atualFase = atual ? Number(atual.fase) || 0 : 0;
		const pedido = veio('fase') ? Number(body.fase) || 0 : atualFase;
		if (!pedido) problemas.push('Escolha a fase.');
		else if (!fases.some((f) => f.codigo === pedido)) problemas.push('A fase escolhida não faz parte da estratégia.');
		else if (pedido !== atualFase || criando) {
			colunas.LIG_ID_FASE = pedido;
			faseMudou = !criando;
			if (faseMudou) {
				const n = await conferirFase(req, atual, pedido, fases);
				if (n && n.status === 403) negado = n.message;
				else if (n && n.status === 409) conflito = n.message;
				else if (n) problemas.push(n.message);
			}
		}
	} else if (veio('fase') && Number(body.fase)) problemas.push('Escolha a estratégia antes da fase.');

	if (criando || veio('situacao')) {
		const s = Number(body.situacao) || 0;
		if (s && (!atual || s !== Number(atual.situacao))) {
			if (!(await situacaoDoLead(s))) problemas.push('A situação escolhida não está marcada como "situação do lead" no cadastro de Status.');
			else colunas.status_lead = s;
		} else if (!s && atual && atual.situacao) colunas.status_lead = null;
	}
	if (criando || veio('probabilidade')) {
		const p = texto(body.probabilidade || 'FRIA').toUpperCase();
		if (!PROBABILIDADE_TEXTO[p]) problemas.push('Escolha a probabilidade: Quente, Média ou Fria.');
		else colunas.PROBABILIDADE = p;
	}
	if (criando || veio('vencimento')) {
		let v = texto(body.vencimento);
		if (!v && criando) v = somarDias(hoje(), await regras.diasVencimento(await regras.empresaDoLead(empresa)));
		if (!dataValida(v)) problemas.push('Informe o vencimento do lead.');
		else colunas.data_vencimento = v;
	}
	await ativo('vendedor', 'vendedor', 'lig_id_responsavel');
	await ativo('operador', 'operador', 'lig_id_operador');
	await ativo('captador', 'captador', 'LIG_ID_CAPTADOR');
	if (colunas.lig_id_responsavel) colunas.data_atribuicao = agora();

	if (criando || veio('indicado_por')) {
		const pedido = Number(body.indicado_por && typeof body.indicado_por === 'object' ? body.indicado_por.id : body.indicado_por) || 0;
		const antes = atual && atual.indicado_por ? atual.indicado_por.id : 0;
		if (pedido && atual && pedido === atual.codigo) problemas.push('O lead não pode indicar a si mesmo.');
		else if (pedido && pedido !== antes) {
			const [x] = await consultar(`SELECT ID_LEAD id FROM ${PRI()}.crm_lead WHERE ID_LEAD = :pedido`, { pedido });
			if (!x) problemas.push(`O lead ${pedido} (indicado por) não existe.`);
			else colunas.lig_id_lead = pedido;
		} else if (!pedido && antes) colunas.lig_id_lead = null;
	}
	if (criando || veio('observacao')) {
		const o = texto(body.observacao);
		if (o.length > 20000) problemas.push('A observação deve ter até 20.000 caracteres.');
		else colunas.OBSERVACAO = o || null;
	}
	const textos = { cep: ['CEP', 10], endereco: ['ENDERECO', 100], bairro: ['BAIRRO', 100], cidade: ['LOCALIDADE', 100] };
	for (const [campo, [coluna, tamanho]] of Object.entries(textos)) {
		if (!(criando || veio(campo))) continue;
		const v = texto(body[campo]);
		if (v.length > tamanho) problemas.push(`${ROTULOS[campo]}: até ${tamanho} caracteres.`);
		else colunas[coluna] = v || null;
	}
	if (criando || veio('uf')) {
		const uf = texto(body.uf).toUpperCase();
		if (uf && !/^[A-Z]{2}$/.test(uf)) problemas.push('UF inválida.');
		else colunas.UF = uf || null;
	}
	if (criando && Number(body.duplicado_de)) {
		const [x] = await consultar(`SELECT ID_LEAD id FROM ${PRI()}.crm_lead WHERE ID_LEAD = :id`, { id: Number(body.duplicado_de) });
		if (x) colunas.LEAD_DUPLICIDADE_ORIGEM_ID = Number(x.id);
	}

	// Telefones: [{ id?, tipo, telefone, observacao }] (os retirados são apagados)
	let contatos = null;
	if (criando || veio('contatos')) {
		contatos = [];
		const lista = Array.isArray(body.contatos) ? body.contatos : [];
		const existentes = new Map((atual ? atual.contatos : []).map((c) => [c.id, c]));
		lista.forEach((c, i) => {
			const linha = `Telefone ${i + 1}`;
			const id = Number(c && c.id) || 0;
			const tipo = texto(c && c.tipo).toUpperCase();
			const d = digitos(c && c.telefone);
			const obs = texto(c && c.observacao);
			const leitura = regras.TIPOS_CONTATO_LEITURA.some((t) => t.valor === tipo) && existentes.has(id) && existentes.get(id).tipo === tipo;
			if (!regras.TIPOS_CONTATO.some((t) => t.valor === tipo) && !leitura) problemas.push(`${linha}: escolha o tipo (celular, comercial ou residencial).`);
			if (d.length < 10 || d.length > 11) problemas.push(`${linha}: informe o telefone com DDD.`);
			if (obs.length > 255) problemas.push(`${linha}: a observação deve ter até 255 caracteres.`);
			if (id && !existentes.has(id)) problemas.push(`${linha}: o telefone ${id} não é deste lead.`);
			contatos.push({ id: existentes.has(id) ? id : 0, tipo, telefone: mascararTelefone(d), observacao: obs });
		});
	}
	// Eventos adicionais: [{ evento }]
	let eventos = null;
	if (criando || veio('eventos')) {
		const lista = [...new Set((Array.isArray(body.eventos) ? body.eventos : []).map((e) => Number(e && typeof e === 'object' ? e.evento : e) || 0).filter(Boolean))];
		const jaTinha = new Set((atual ? atual.eventos : []).map((e) => e.evento));
		const novos = lista.filter((e) => !jaTinha.has(e));
		if (novos.length) {
			const ok = new Set((await consultar(`SELECT id FROM ${PRI()}.crm_eventos WHERE id IN (:novos)`, { novos })).map((e) => Number(e.id)));
			novos.filter((e) => !ok.has(e)).forEach((e) => problemas.push(`O evento adicional ${e} não existe.`));
		}
		eventos = lista;
	}
	return { colunas, problemas, negado, conflito, contatos, eventos, fases, empresa, faseMudou };
}

async function gravarContatos(leadId, contatos, transaction) {
	if (!contatos) return;
	const atuais = await consultar(`SELECT ID_CONTATO id FROM ${PRI()}.crm_lead_contato WHERE LIG_ID_LEAD = :lead`, { lead: leadId }, transaction);
	const ficam = new Set(contatos.filter((c) => c.id).map((c) => c.id));
	const sair = atuais.map((c) => Number(c.id)).filter((id) => !ficam.has(id));
	if (sair.length) await executar(`DELETE FROM ${PRI()}.crm_lead_contato WHERE LIG_ID_LEAD = :lead AND ID_CONTATO IN (:sair)`, { lead: leadId, sair }, transaction);
	for (const c of contatos) {
		const valores = { tipo: c.tipo, telefone: c.telefone, observacao: c.observacao };
		if (c.id) await executar(`UPDATE ${PRI()}.crm_lead_contato SET TIPO_CONTATO = :tipo, NUM_TELEFONE = :telefone, OBSERVACAO = :observacao WHERE ID_CONTATO = :id`, { ...valores, id: c.id }, transaction);
		else await executar(`INSERT INTO ${PRI()}.crm_lead_contato (LIG_ID_LEAD, TIPO_CONTATO, NUM_TELEFONE, OBSERVACAO, DATA_CADASTRO) VALUES (:lead, :tipo, :telefone, :observacao, CURDATE())`, { ...valores, lead: leadId }, transaction);
	}
}

async function gravarEventos(leadId, eventos, colaboradorId, transaction) {
	if (!eventos) return;
	const atuais = new Set((await consultar(`SELECT LIG_ID_EVENTO e FROM ${PRI()}.crm_lead_eventos WHERE LIG_ID_LEAD = :lead`, { lead: leadId }, transaction)).map((e) => Number(e.e)));
	const sair = [...atuais].filter((e) => !eventos.includes(e));
	if (sair.length) await executar(`DELETE FROM ${PRI()}.crm_lead_eventos WHERE LIG_ID_LEAD = :lead AND LIG_ID_EVENTO IN (:sair)`, { lead: leadId, sair }, transaction);
	for (const e of eventos.filter((x) => !atuais.has(x))) {
		await executar(`INSERT INTO ${PRI()}.crm_lead_eventos (LIG_ID_LEAD, LIG_ID_EVENTO, DATACADASTRO, LIG_ID_COLABORADOR) VALUES (:lead, :evento, NOW(), :colaborador)`,
			{ lead: leadId, evento: e, colaborador: colaboradorId }, transaction);
	}
}

/** Colaborador que fica como autor dos eventos adicionais (o usuário, senão quem cadastrou o lead ou o vendedor). */
async function autorEventos(req, atual) {
	return (await usuarioDoDesktop(req)) || (atual && (atual.cadastrado_por || atual.vendedor)) || 0;
}

/**
 * Grava um lead novo já validado por `montar` (transação própria), com o histórico automático. Usado pelo cadastro, pela
 * importação e pelas indicações. Devolve o código.
 */
async function gravarNovo(req, m, { usuario, historico = 'Novo cadastro de lead.' } = {}) {
	const quem = usuario === undefined ? await usuarioDoDesktop(req) : usuario;
	const autor = quem || Number(m.colunas.lig_id_responsavel) || 0;
	return principal.transaction(async (transaction) => {
		const efeito = await efeitoDaFase({ atual: null, fase: m.colunas.LIG_ID_FASE, fases: m.fases, empresa: m.empresa, transaction });
		const colunas = {
			...m.colunas, ...efeito.colunas, SITUACAO: 'False', LIG_ID_COLABORADOR: quem || null,
		};
		if (!colunas.DATA_TERMINO_EFETIVO) colunas.DATA_TERMINO_EFETIVO = '0000-00-00 00:00:00';
		if (efeito.colunas.status_lead && m.colunas.status_lead) colunas.status_lead = m.colunas.status_lead; // a escolhida no cadastro vale
		const nomes = Object.keys(colunas);
		const [novo] = await principal.query(`INSERT INTO ${PRI()}.crm_lead (${nomes.join(', ')}, DATA_CADASTRO) VALUES (${nomes.map((n) => `:${n}`).join(', ')}, CURDATE())`,
			{ replacements: colunas, type: QueryTypes.INSERT, transaction });
		await gravarContatos(novo, m.contatos, transaction);
		await gravarEventos(novo, m.eventos, autor, transaction);
		await registrarHistorico(novo, quem, [historico], transaction);
		return novo;
	});
}

/** POST /crm_lead — corpo do cadastro (191.02); aceita `duplicado_de` (gravado como possível duplicado). */
async function create(req, res) {
	if (await semPermissao(req, res, '02')) return;
	try {
		const body = req.body || {};
		const m = await montar(req, body, null);
		if (m.negado) return res.status(403).json({ message: m.negado });
		if (m.problemas.length) return responder422(res, m.problemas);
		const usuario = await usuarioDoDesktop(req);
		const autor = usuario || Number(m.colunas.lig_id_responsavel) || 0;
		if (m.eventos && m.eventos.length && !autor) return responder422(res, ['Seu usuário não está no cadastro de colaboradores: os eventos adicionais precisam de um colaborador.']);
		const id = await gravarNovo(req, m, { usuario });
		const depois = await lerRegistro(req, id) || { codigo: id, nome: m.colunas.DESCRICAO };
		await registrarLog(req, 'I', null, depois);
		res.status(201).json(depois);
	} catch (erro) {
		console.error('Erro ao cadastrar o lead do CRM:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar o lead.' });
	}
}

/** PUT /crm_lead/:id — os mesmos campos do POST; só os enviados mudam. Não mexe no convertido (SITUACAO/DATA_CONVERSAO). */
async function update(req, res) {
	if (await semPermissao(req, res, '03')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await lerRegistro(req, id);
		if (!atual) return res.status(404).json({ message: 'Lead não encontrado.' });
		const body = req.body || {};
		const m = await montar(req, body, atual);
		if (m.negado) return res.status(403).json({ message: m.negado });
		if (m.conflito) return res.status(409).json({ message: m.conflito });
		if (m.problemas.length) return responder422(res, m.problemas);
		const usuario = await usuarioDoDesktop(req);
		const autor = await autorEventos(req, atual);
		if (m.eventos && m.eventos.some((e) => !atual.eventos.some((x) => x.evento === e)) && !autor) {
			return responder422(res, ['Seu usuário não está no cadastro de colaboradores: os eventos adicionais precisam de um colaborador.']);
		}
		await principal.transaction(async (transaction) => {
			let mensagens = [];
			let colunas = { ...m.colunas };
			if (m.faseMudou) {
				const efeito = await efeitoDaFase({ atual, fase: m.colunas.LIG_ID_FASE, fases: m.fases, empresa: m.empresa, transaction });
				colunas = { ...colunas, ...efeito.colunas };
				if (m.colunas.status_lead !== undefined && efeito.colunas.status_lead) colunas.status_lead = m.colunas.status_lead;
				mensagens = efeito.mensagens;
			}
			if (m.colunas.status_lead && Number(m.colunas.status_lead) !== Number(atual.situacao)) {
				const s = await situacaoDoLead(m.colunas.status_lead, transaction);
				mensagens.push(`Alterada a situação do lead para: ${s ? s.descricao : m.colunas.status_lead}`);
			}
			const nomes = Object.keys(colunas);
			await executar(`UPDATE ${PRI()}.crm_lead SET ${nomes.map((n) => `${n} = :${n}`).concat('DATA_ALTERACAO = CURDATE()').join(', ')} WHERE ID_LEAD = :id_lead`,
				{ ...colunas, id_lead: id }, transaction);
			await gravarContatos(id, m.contatos, transaction);
			await gravarEventos(id, m.eventos, autor, transaction);
			await registrarHistorico(id, usuario, [...new Set(mensagens)], transaction);
		});
		const depois = await lerRegistro(req, id) || atual;
		await registrarLog(req, 'A', atual, depois);
		res.json(depois);
	} catch (erro) {
		console.error('Erro ao alterar o lead do CRM:', erro);
		res.status(500).json({ message: 'Erro ao alterar o lead.' });
	}
}

/* ---------- exclusão ---------- */

const USOS = () => [
	{ nome: 'cliente(s) convertido(s)', sql: `SELECT COUNT(*) qtd FROM ${PUB()}.cad_clie WHERE LIG_ID_LEAD = :codigo` },
	{ nome: 'oportunidade(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.crm_oportunidade WHERE LEAD_ORIGEM_ID = :codigo` },
	{ nome: 'orçamento(s)/pedido(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.cad_orca WHERE LEAD_ORIGEM_ID = :codigo` },
	{ nome: 'compromisso(s) da agenda', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.agenda WHERE LIG_ID_LEAD = :codigo` },
	{ nome: 'solicitação(ões) de agendamento', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.agenda_solicitacao WHERE LEAD_ID = :codigo` },
	{ nome: 'chamada(s) do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.crm_chamada WHERE LIG_ID_LEAD = :codigo` },
	{ nome: 'envio(s) de SMS', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.sms_envio_pessoa WHERE LEAD_ID = :codigo` },
	{ nome: 'tarefa(s) antiga(s) do CRM', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.crm_tarefa WHERE LIG_ID_LEAD = :codigo OR (RELATIVO = 'LEAD' AND LIG_ID_RELATIVO = :codigo)` },
	{ nome: 'lead(s) indicado(s) por ele', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.crm_lead WHERE lig_id_lead = :codigo` },
];

/**
 * DELETE /crm_lead/:ids (191.04) — tudo ou nada: com algum em uso, nenhum é excluído (409 com os vínculos). Telefones,
 * eventos, notas, pedagógico e atendimentos saem junto; as tarefas (Minhas tarefas), depois da confirmação da
 * quantidade (?tarefas=1).
 */
async function remover(req, res) {
	if (await semPermissao(req, res, '04')) return;
	const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
	if (!ids.length) return responder422(res, ['Informe os leads a excluir.']);
	try {
		const registros = [];
		const emUsoLista = [];
		for (const id of ids) {
			const registro = await lerRegistro(req, id);
			if (!registro) continue;
			registros.push(registro);
			const usos = await emUso(USOS(), { codigo: id });
			if (usos.length) emUsoLista.push(`${id} - ${registro.nome.slice(0, 80)}: ${usos.join(', ')}`);
		}
		if (!registros.length) return res.status(404).json({ message: 'Lead(s) não encontrado(s).' });
		if (emUsoLista.length) {
			return res.status(409).json({
				message: `Nenhum lead foi excluído: há leads com cliente, oportunidade, orçamento, agenda, chamada, SMS, tarefa antiga ou indicações ligados. Desmarque esses leads e exclua os demais:<br>${emUsoLista.join('<br>')}`,
				erros: emUsoLista,
			});
		}
		const lista = registros.map((r) => r.codigo);
		const qtdTarefas = await tarefasCrm.contar(lista, undefined, 'L');
		if (qtdTarefas && String((req.query || {}).tarefas) !== '1') {
			return res.status(409).json({
				codigo: 'confirmar_tarefas', quantidade: qtdTarefas,
				message: `${qtdTarefas === 1 ? 'Há 1 tarefa ligada' : `Há ${qtdTarefas} tarefas ligadas`} ${lista.length === 1 ? 'a este lead' : 'a estes leads'}. Ao excluir, ${qtdTarefas === 1 ? 'ela também será excluída' : 'elas também serão excluídas'}, com os comentários e anexos.`,
			});
		}
		let tarefas = { quantidade: 0, concluir: async () => {} };
		const apagar = async (sql, transaction) => {
			try { await executar(sql, { lista }, transaction); } catch (e) { if (!/doesn't exist|Unknown column/i.test(String(e && (e.message || (e.original && e.original.message))))) throw e; }
		};
		await principal.transaction(async (transaction) => {
			tarefas = await tarefasCrm.excluir(req, lista, transaction, 'L');
			await executar(`DELETE FROM ${PRI()}.crm_lead_contato WHERE LIG_ID_LEAD IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI()}.crm_lead_eventos WHERE LIG_ID_LEAD IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI()}.crm_lead_auditoria WHERE LIG_ID_LEAD IN (:lista)`, { lista }, transaction);
			await apagar(`DELETE FROM ${PRI()}.crm_lead_pedagogico WHERE LIG_ID_CRM_LEAD IN (:lista)`, transaction);
			await apagar(`DELETE FROM ${PRI()}.crm_lead_atendimento_mktzap WHERE LEAD_ID IN (:lista)`, transaction);
			await executar(`UPDATE ${PRI()}.crm_lead SET LEAD_DUPLICIDADE_ORIGEM_ID = NULL WHERE LEAD_DUPLICIDADE_ORIGEM_ID IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI()}.crm_lead WHERE ID_LEAD IN (:lista)`, { lista }, transaction);
		});
		await tarefas.concluir();
		for (const antes of registros) await registrarLog(req, 'E', antes, null);
		const comTarefas = tarefas.quantidade ? ` ${tarefas.quantidade === 1 ? '1 tarefa excluída junto.' : `${tarefas.quantidade} tarefas excluídas junto.`}` : '';
		res.json({ message: (registros.length === 1 ? 'Lead excluído.' : `${registros.length} leads excluídos.`) + comTarefas, tarefas: tarefas.quantidade });
	} catch (erro) {
		console.error('Erro ao excluir o lead do CRM:', erro);
		res.status(500).json({ message: 'Erro ao excluir os leads.' });
	}
}

/* ---------- prévia e opções ---------- */

/** GET /crm_lead/:id/resumo — prévia da listagem: o cadastro, as fases, as tarefas abertas, os 3 próximos compromissos e as últimas 5 notas. */
async function resumo(req, res) {
	if (await semPermissao(req, res, '01')) return;
	try {
		const r = await lerRegistro(req, helper.verificarDecodificarPk(req.params.id));
		if (!r) return res.status(404).json({ message: 'Lead não encontrado.' });
		const [ultimas, tarefas, agenda] = await Promise.all([
			notasDo(r.codigo, 5),
			tarefasCrm.resumoDeVarias([r.codigo], undefined, 'L').catch(() => ({})),
			require('./lead_compromissos').deVarios([r.codigo], { futuros: true }).catch(() => ({})),
		]);
		const t = tarefas[r.codigo] || { tarefas_abertas: 0, tarefas_atrasadas: 0, proxima_tarefa: null };
		const proximos = agenda[r.codigo] || [];
		res.json({
			...r, notas: ultimas, tarefas: t.proxima_tarefa ? [{ ...t.proxima_tarefa, id: t.proxima_tarefa.codigo }] : [], tarefas_abertas: t.tarefas_abertas, tarefas_atrasadas: t.tarefas_atrasadas,
			compromissos: proximos.slice(0, 3), compromissos_proximos: proximos.length,
		});
	} catch (erro) {
		console.error('Erro ao montar o resumo do lead:', erro);
		res.status(500).json({ message: 'Erro ao carregar o resumo do lead.' });
	}
}

/**
 * GET /crm_lead/opcoes — estratégias (das empresas liberadas) com as fases, situações, eventos ativos (com a mídia),
 * probabilidades, tipos de telefone, padrões (parâmetros do CRM da empresa do login) e o que o usuário pode fazer.
 */
async function opcoes(req, res) {
	if (await semPermissao(req, res, '01')) return;
	try {
		const funcoes = ['11', '12', '02', '03', '04', '07', '13', '16', '17', '10', '14'];
		const [l, permissoes] = await Promise.all([filtros.listas(req), Promise.all(funcoes.map((f) => pode(req, f)))]);
		const p = Object.fromEntries(funcoes.map((f, i) => [f, !!permissoes[i]]));
		const ativas = l.estrategias.filter((e) => e.ativo === 'S');
		const ids = ativas.map((e) => Number(e.valor));
		const fases = ids.length ? await consultar(`SELECT f.LIG_ID_ESTRATEGIA estrategia, f.LIG_ID_FASE codigo, TRIM(st.DESCRICAO) descricao, COALESCE(st.COR, 0) cor, f.PRIORIDADE prioridade,
				IF(UPPER(COALESCE(st.CRM_DEFINIR_FASE_MANUALMENTE, 'True')) = 'FALSE', 0, 1) manual, IF(${verdadeiro('st.ENCERRA_ESTRATEGIA')}, 1, 0) encerra
			FROM ${PRI()}.crm_estrategia_fase f LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = f.LIG_ID_FASE
			WHERE f.LIG_ID_ESTRATEGIA IN (:ids) ORDER BY f.LIG_ID_ESTRATEGIA, f.PRIORIDADE, f.ID_REGISTRO`, { ids }) : [];
		const empresa = await regras.empresaDoLead(null);
		const [params, dias] = await Promise.all([regras.parametrosCrm(empresa), regras.diasVencimento(empresa)]);
		res.json({
			estrategias: ativas.map((e) => ({
				codigo: Number(e.valor), descricao: e.texto, empresa: Number(e.empresa) || null,
				fases: fases.filter((f) => Number(f.estrategia) === Number(e.valor)).map((f) => ({
					codigo: Number(f.codigo), descricao: f.descricao || '', cor: Number(f.cor) || 0, prioridade: Number(f.prioridade) || 0, manual: !!Number(f.manual), encerra: !!Number(f.encerra),
				})),
			})),
			situacoes: l.situacoes.filter((s) => s.ativo === 'S').map((s) => ({ codigo: Number(s.valor), descricao: s.texto, cor: Number(s.cor) || 0 })),
			eventos: l.eventos.filter((e) => e.ativo === 'S').map((e) => ({ codigo: Number(e.valor), descricao: e.texto, midia: Number(e.midia) || null, midia_nome: e.midia_nome || '' })),
			probabilidades: regras.PROBABILIDADES,
			tipos_contato: [...regras.TIPOS_CONTATO, ...regras.TIPOS_CONTATO_LEITURA.map((t) => ({ ...t, somente_leitura: true }))],
			padroes: { dias_vencimento: dias, estrategia: params.estrategia, evento: params.evento, fase_vendedor: params.fase_vendedor, situacao_vendedor: params.situacao_vendedor, empresa },
			pode: {
				ver_outros: p['11'], ver_vencidos: p['12'], incluir: p['02'], alterar: p['03'], excluir: p['04'], converter: p['07'],
				atribuir: p['13'], retorno: p['16'], relatorios: p['17'], importar: p['10'] && p['14'],
			},
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções dos leads:', erro);
		res.status(500).json({ message: 'Erro ao carregar as listas dos leads.' });
	}
}

module.exports = {
	index, busca, read, create, update, delete: remover, notas, incluirNota, mudarFase, retorno, atribuir,
	duplicidade, parecidos, clientesParecidos, converter, resumo, opcoes, filtros: filtros.catalogo,
	// usados pela oportunidade e pelo cadastro de clientes
	conferirConversao, marcarConvertido,
	// usados pela importação e pelas indicações (lead_importacao.js)
	montar, gravarNovo, gravarEventos, usuarioDoDesktop, situacaoDoLead, lerRegistro, registrarLog, registrarHistorico,
	mascararTelefone, mascararDocumento, cpfValido, cnpjValido,
	// usados pelo funil e pelo relatório (lead_funil.js)
	condicoes, CAMPOS, ORIGEM, ordenacao, paraLinha, fasesDa, notasDo, contatosDo,
	// para os testes
	efeitoDaFase, conferirFase, procurarParecidos, ROTULOS, USOS,
};
