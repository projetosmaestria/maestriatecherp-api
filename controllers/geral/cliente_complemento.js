const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { ieValida } = require('../../utils/inscricao_estadual');

/*
 * Listas vinculadas ao cliente que só existiam no desktop (CADCLIENTES.pas): sócios (com escritório/contador,
 * restrições e número da consulta), avalistas, especialidades, descontos por produto, inscrições estaduais e
 * municipais adicionais e transação/série por empresa. Usado por controllers/geral/cliente.js na leitura
 * (contexto=cadastro), na validação, na gravação, na auditoria e na exclusão.
 *
 *   validar(body, problemas, { req, doc })   listas que vieram no corpo, validadas (ausentes = não mexer)
 *   permissoesNecessarias(codigo, listas)    permissões exigidas pelo que mudou (avalistas 001.23, descontos 001.12)
 *   gravar(codigo, listas, transaction?)     apaga e regrava só as listas enviadas, numa transação
 *   ler(codigo, req?)                        listas com os nomes (com req: transações só das empresas liberadas)
 *   paraLog(listas) / ROTULOS                texto no formato do log de alterações
 *   EXCLUIR                                  comandos que tiram as listas junto com o cliente (desc_prod conta como uso)
 *
 *   GET /cliente/opcoes_complemento          especialidades, empresas liberadas, transações ativas e séries de cada uma
 */

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const PRINCIPAL = () => bancoEmpresa.banco('principal');
const soDigitos = (v) => String(v || '').replace(/\D/g, '');
const texto = (v) => String(v ?? '').trim();
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
// Data vazia como o desktop grava nos contatos (cli_socios aceita também 0000-00-00, lido como vazio)
const SEM_DATA = '1899-12-30';
const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && d > '1900-01-01';
const dataTela = (d) => { const t = String(d || '').slice(0, 10); return dataValida(t) ? t : ''; };
const br = (d) => (d ? d.split('-').reverse().join('/') : '');
const numeroBr = (n) => Number(n || 0).toFixed(2).replace('.', ',').replace(/,00$/, '');

const ROTULOS = {
	socios: 'Sócios', contabil: 'Escritório / contador', contabil_tel: 'Telefone do escritório / contador',
	restricoes: 'Com restrições', num_consulta: 'Número da consulta', avalistas: 'Avalistas', especialidades: 'Especialidades',
	descontos: 'Descontos por produto', inscricoes_estaduais: 'Inscrições estaduais adicionais',
	inscricoes_municipais: 'Inscrições municipais adicionais', transacoes: 'Transação e série por empresa',
};

// Funções da permissão 001 conferidas pela API quando a lista muda (como o desktop, CLIENTES.pas)
const PERMISSOES = {
	avalistas: { codigo: '001.23', acao: 'alterar os avalistas de clientes', funcao: 'Avalistas (001.23)' },
	descontos: { codigo: '001.12', acao: 'alterar os descontos especiais de produtos do cliente', funcao: 'Descontos especiais para produtos (001.12)' },
};

function cpfValido(cpf) {
	if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
	for (const t of [9, 10]) {
		let soma = 0;
		for (let i = 0; i < t; i++) soma += Number(cpf[i]) * (t + 1 - i);
		if ((soma * 10) % 11 % 10 !== Number(cpf[t])) return false;
	}
	return true;
}
const mascaraCpf = (d) => d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
const lista = (v) => (Array.isArray(v) ? v : null);
const limite = (problemas, rotulo, valor, max) => { if (valor.length > max) problemas.push(`${rotulo} deve ter até ${max} caracteres`); return valor; };

/** Listas do corpo validadas e normalizadas; o que não veio fica de fora (não é alterado). */
async function validar(body, problemas, contexto = {}) {
	const listas = {};
	const { req } = contexto;

	// Sócios e os campos da aba Sócios do desktop (escritório/contador, restrições e número da consulta)
	const socios = lista(body.socios);
	if (socios) {
		const nomes = new Map();
		const cpfs = new Map();
		let soma = 0;
		listas.socios = socios.map((s, i) => {
			const n = i + 1;
			const r = `Sócio ${n}`;
			const nome = limite(problemas, `${r}: nome`, texto(s && s.nome), 50);
			if (!nome) problemas.push(`${r}: informe o nome`);
			else if (nomes.has(nome.toLowerCase())) problemas.push(`${r}: ${nome} já está na lista (sócio ${nomes.get(nome.toLowerCase())})`);
			else nomes.set(nome.toLowerCase(), n);
			let cpf = soDigitos(s && s.cpf);
			if (cpf) {
				if (!cpfValido(cpf)) problemas.push(`${r}: CPF inválido`);
				else if (cpfs.has(cpf)) problemas.push(`${r}: CPF repetido (sócio ${cpfs.get(cpf)})`);
				else cpfs.set(cpf, n);
				cpf = cpfValido(cpf) ? mascaraCpf(cpf) : cpf;
			}
			const nasc = texto(s && s.data_nasc).slice(0, 10);
			if (nasc && (!dataValida(nasc) || nasc > new Date().toISOString().slice(0, 10))) problemas.push(`${r}: data de nascimento inválida`);
			const quota = s && s.quota !== undefined && s.quota !== null && s.quota !== '' ? Number(String(s.quota).replace(',', '.')) : 0;
			if (!Number.isFinite(quota) || quota < 0 || quota > 100) problemas.push(`${r}: a quota deve ficar entre 0 e 100%`);
			else soma += quota;
			return { nome, cpf, data_nasc: nasc && dataValida(nasc) ? nasc : '', quota: Math.round((Number.isFinite(quota) ? quota : 0) * 100) / 100 };
		});
		if (Math.round(soma * 100) > 10000) problemas.push(`Sócios: a soma das quotas (${numeroBr(soma)}%) passa de 100%`);
	}
	const campos = {};
	if (body.contabil !== undefined) campos.contabil = limite(problemas, ROTULOS.contabil, texto(body.contabil), 50);
	if (body.contabil_tel !== undefined) campos.contabil_tel = limite(problemas, ROTULOS.contabil_tel, texto(body.contabil_tel), 15);
	if (body.restricoes !== undefined) {
		const v = texto(body.restricoes).toUpperCase() || 'N';
		if (!['S', 'N'].includes(v)) problemas.push(`${ROTULOS.restricoes}: use Sim ou Não`);
		campos.restricoes = v;
	}
	if (body.num_consulta !== undefined) {
		const v = body.num_consulta === '' || body.num_consulta === null ? 0 : Number(body.num_consulta);
		if (!Number.isInteger(v) || v < 0 || v > 9999999999) problemas.push(`${ROTULOS.num_consulta}: informe um número inteiro`);
		campos.num_consulta = Number.isInteger(v) ? v : 0;
	}
	if (Object.keys(campos).length) listas.campos = campos;

	// Avalistas (cli_aval)
	const avalistas = lista(body.avalistas);
	if (avalistas) {
		const max = { nome: 50, setor: 20, telefone: 15, ramal: 5, fax: 15, celular: 15, email: 50, observacoes: 255 };
		const rot = { nome: 'nome', setor: 'setor', telefone: 'telefone', ramal: 'ramal', fax: 'fax', celular: 'celular', email: 'e-mail', observacoes: 'observações' };
		listas.avalistas = avalistas.map((a, i) => {
			const item = {};
			Object.entries(max).forEach(([c, m]) => { item[c] = limite(problemas, `Avalista ${i + 1}: ${rot[c]}`, texto(a && a[c]), m); });
			if (!item.nome) problemas.push(`Avalista ${i + 1}: informe o nome`);
			if (item.email && !/^\S+@\S+\.\S+$/.test(item.email)) problemas.push(`Avalista ${i + 1}: e-mail inválido`);
			item.email = item.email.toLowerCase();
			return item;
		});
	}

	// Especialidades (catálogo especialidades)
	const especialidades = lista(body.especialidades);
	if (especialidades) {
		const ids = especialidades.map((e) => Number(e && typeof e === 'object' ? e.especialidade_id ?? e.codigo : e)).filter((n) => n > 0);
		const unicos = [...new Set(ids)];
		if (unicos.length !== ids.length) problemas.push('Especialidades: a mesma especialidade está na lista mais de uma vez');
		const ok = unicos.length ? (await consultar('SELECT ID c FROM especialidades WHERE ID IN (:ids)', { ids: unicos })).map((r) => Number(r.c)) : [];
		unicos.filter((id) => !ok.includes(id)).forEach((id) => problemas.push(`Especialidade ${id} não encontrada`));
		listas.especialidades = unicos;
	}

	// Descontos especiais por produto (desc_prod: um por produto)
	const descontos = lista(body.descontos);
	if (descontos) {
		const vistos = new Set();
		listas.descontos = descontos.map((d, i) => {
			const produto = Number(helper.verificarDecodificarPk(d && (d.produto_id ?? d.produto))) || 0;
			const desconto = Number(String(d && d.desconto !== undefined ? d.desconto : '').replace(',', '.'));
			if (!produto) problemas.push(`Desconto ${i + 1}: informe o produto`);
			else if (vistos.has(produto)) problemas.push(`Desconto ${i + 1}: o produto ${produto} já está na lista`);
			vistos.add(produto);
			if (!Number.isFinite(desconto) || desconto <= 0 || desconto > 100) problemas.push(`Desconto ${i + 1}${produto ? ` (produto ${produto})` : ''}: o desconto deve ser maior que 0 e no máximo 100%`);
			return { produto, desconto: Math.round((Number.isFinite(desconto) ? desconto : 0) * 100) / 100 };
		});
		const ids = [...vistos].filter(Boolean);
		const ok = ids.length ? (await consultar('SELECT CODIGO c FROM cad_prod WHERE CODIGO IN (:ids)', { ids })).map((r) => Number(r.c)) : [];
		ids.filter((id) => !ok.includes(id)).forEach((id) => problemas.push(`Produto ${id} não encontrado`));
	}

	// Inscrições estaduais adicionais (multiplas_inscricoes, TIPO = CLIENTE): no máximo uma ativa por UF
	const ies = lista(body.inscricoes_estaduais);
	if (ies) {
		const ativas = new Map();
		const vistas = new Set();
		listas.inscricoes_estaduais = ies.map((x, i) => {
			const r = `Inscrição estadual ${i + 1}`;
			const inscricao = limite(problemas, r, texto(x && x.inscricao), 15);
			const uf = texto(x && x.uf).toUpperCase();
			const ativa = texto(x && x.ativa).toUpperCase() === 'N' ? 'N' : 'S';
			if (!inscricao) problemas.push(`${r}: informe o número`);
			if (!UFS.includes(uf)) problemas.push(`${r}: informe a UF`);
			else if (inscricao && !ieValida(inscricao, uf)) problemas.push(`${r}: ${inscricao} não é uma inscrição estadual válida para ${uf}`);
			const chave = `${uf}|${soDigitos(inscricao) || inscricao.toUpperCase()}`;
			if (inscricao && vistas.has(chave)) problemas.push(`${r}: ${inscricao} (${uf}) já está na lista`);
			vistas.add(chave);
			if (ativa === 'S' && UFS.includes(uf)) {
				if (ativas.has(uf)) problemas.push(`${r}: já existe uma inscrição ativa para ${uf} (inscrição ${ativas.get(uf)}); inative uma delas`);
				else ativas.set(uf, i + 1);
			}
			return { inscricao, uf, ativa };
		});
	}

	// Inscrições municipais adicionais (inscricoes_cmc)
	const cmcs = lista(body.inscricoes_municipais);
	if (cmcs) {
		const vistas = new Set();
		listas.inscricoes_municipais = cmcs.map((x, i) => {
			const r = `Inscrição municipal ${i + 1}`;
			const inscricao = limite(problemas, r, texto(x && x.inscricao), 15);
			if (!inscricao) problemas.push(`${r}: informe o número`);
			else if (vistas.has(inscricao.toUpperCase())) problemas.push(`${r}: ${inscricao} já está na lista`);
			vistas.add(inscricao.toUpperCase());
			return { inscricao, ativa: texto(x && x.ativa).toUpperCase() === 'N' ? 'N' : 'S' };
		});
	}

	// Transação e série por empresa (principal.cliente_transacoes_series): só empresas liberadas ao usuário;
	// as linhas das demais empresas ficam como estão
	const transacoes = lista(body.transacoes);
	if (transacoes) {
		const permitidas = await filiais.permitidas(req);
		const vistas = new Set();
		const itens = transacoes.map((t) => ({
			empresa: Number(t && t.empresa) || 0, transacao: Number(t && t.transacao) || 0, serie: Number(t && t.serie) || 0,
		}));
		const empresas = [...new Set(itens.map((t) => t.empresa).filter(Boolean))];
		const existentes = empresas.length ? (await consultar(`SELECT FILIAL f FROM ${PRINCIPAL()}.empresas WHERE FILIAL IN (:empresas)`, { empresas })).map((r) => Number(r.f)) : [];
		const pares = itens.filter((t) => t.empresa && t.transacao);
		const trans = pares.length ? await consultar(`SELECT FILIAL f, CODIGO c, ATIVA a, SERIE1 s1, SERIE2 s2, SERIE3 s3, SERIE4 s4, SERIE5 s5 FROM ${PRINCIPAL()}.transacoes
			WHERE (FILIAL, CODIGO) IN (${pares.map(() => '(?, ?)').join(', ')})`, pares.flatMap((t) => [t.empresa, t.transacao])) : [];
		const series = itens.some((t) => t.serie) ? await consultar(`SELECT FILIAL f, CODIGO c FROM ${PRINCIPAL()}.series WHERE CODIGO IN (:ids)`, { ids: [...new Set(itens.map((t) => t.serie).filter(Boolean))] }) : [];
		// Transação inativa que já estava gravada pode continuar (o desktop só oferece as ativas para incluir)
		const gravadas = contexto.codigo ? await consultar(`SELECT FILIAL f, TRANSACAO_ID t FROM ${PRINCIPAL()}.cliente_transacoes_series WHERE CLIENTE_ID = :c`, { c: Number(contexto.codigo) }) : [];
		itens.forEach((t, i) => {
			const r = `Transação ${i + 1}`;
			if (!t.empresa || !t.transacao || !t.serie) { problemas.push(`${r}: escolha a empresa, a transação e a série`); return; }
			if (permitidas !== null && !permitidas.includes(t.empresa)) { problemas.push(`${r}: a empresa ${t.empresa} não está liberada para você (Colaboradores > Liberação de filial)`); return; }
			if (!existentes.includes(t.empresa)) { problemas.push(`${r}: empresa ${t.empresa} não encontrada`); return; }
			const tr = trans.find((x) => Number(x.f) === t.empresa && Number(x.c) === t.transacao);
			if (!tr) { problemas.push(`${r}: transação ${t.transacao} não encontrada na empresa ${t.empresa}`); return; }
			if (tr.a === 'N' && !gravadas.some((g) => Number(g.f) === t.empresa && Number(g.t) === t.transacao)) problemas.push(`${r}: a transação ${t.transacao} está inativa`);
			const daTransacao = [tr.s1, tr.s2, tr.s3, tr.s4, tr.s5].map(Number).filter(Boolean);
			if (!daTransacao.includes(t.serie) || !series.some((s) => Number(s.c) === t.serie && Number(s.f) === t.empresa)) problemas.push(`${r}: a série ${t.serie} não é uma série da transação ${t.transacao} na empresa ${t.empresa}`);
			const chave = `${t.empresa}|${t.transacao}|${t.serie}`;
			if (vistas.has(chave)) problemas.push(`${r}: transação e série repetidas na empresa ${t.empresa}`);
			vistas.add(chave);
		});
		listas.transacoes = { empresas: permitidas, itens };
	}

	// Documento do cliente: gravado em multiplas_inscricoes.CNPJ (como o desktop)
	if (contexto.doc) listas.doc = String(contexto.doc).trim();
	return listas;
}

const normalizarAvalistas = (l) => JSON.stringify((l || []).map((a) => ['nome', 'setor', 'telefone', 'ramal', 'fax', 'celular', 'email', 'observacoes'].map((c) => (c === 'email' ? texto(a[c]).toLowerCase() : texto(a[c])))));
const normalizarDescontos = (l) => JSON.stringify((l || []).map((d) => [Number(d.produto), Number(d.desconto).toFixed(2)]).sort((a, b) => a[0] - b[0]));

/** Permissões exigidas pelas listas que mudaram (codigo = null na inclusão). */
async function permissoesNecessarias(codigo, listas) {
	const necessarias = [];
	if (!listas.avalistas && !listas.descontos) return necessarias;
	const atuais = codigo ? await lerListas(codigo, ['avalistas', 'descontos']) : { avalistas: [], descontos: [] };
	if (listas.avalistas && normalizarAvalistas(listas.avalistas) !== normalizarAvalistas(atuais.avalistas)) necessarias.push(PERMISSOES.avalistas);
	if (listas.descontos && normalizarDescontos(listas.descontos) !== normalizarDescontos(atuais.descontos.map((d) => ({ produto: d.codigo, desconto: d.desconto })))) necessarias.push(PERMISSOES.descontos);
	return necessarias;
}

/** Grava as listas que vieram (apaga e regrava por cliente, como o desktop), tudo numa transação. */
async function gravar(codigo, listas, transaction) {
	const c = Number(codigo);
	if (!c || !listas || !Object.keys(listas).length) return;
	if (!transaction) return publico.transaction((t) => gravar(c, listas, t));
	const run = (sql, rep) => executar(sql, { c, ...rep }, transaction);

	if (listas.campos) {
		const sets = Object.keys(listas.campos).map((k) => `${k.toUpperCase()} = :${k}`);
		await run(`UPDATE cad_clie SET ${sets.join(', ')} WHERE CODIGO = :c`, listas.campos);
	}
	if (listas.socios) {
		await run('DELETE FROM cli_socios WHERE CLIENTE = :c');
		for (const [i, s] of listas.socios.entries()) {
			await run('INSERT INTO cli_socios (CLIENTE, SEQUENCIA, SOCIO, CPF, DATA_NASC, QUOTA) VALUES (:c, :seq, :nome, :cpf, :nasc, :quota)',
				{ seq: i + 1, nome: s.nome, cpf: s.cpf, nasc: s.data_nasc || SEM_DATA, quota: s.quota });
		}
	}
	if (listas.avalistas) {
		await run('DELETE FROM cli_aval WHERE CLIENTE = :c');
		for (const [i, a] of listas.avalistas.entries()) {
			await run(`INSERT INTO cli_aval (CLIENTE, SEQUENCIA, NOME, TELEFONE, RAMAL, FAX, CELULAR, EMAIL, OBSERVACOES, SETOR)
				VALUES (:c, :seq, :nome, :telefone, :ramal, :fax, :celular, :email, :observacoes, :setor)`, { seq: i + 1, ...a });
		}
	}
	if (listas.especialidades) {
		await run('DELETE FROM cliente_especialidade WHERE CLIENTE_ID = :c');
		for (const e of listas.especialidades) await run('INSERT INTO cliente_especialidade (CLIENTE_ID, ESPECIALIDADE_ID) VALUES (:c, :e)', { e });
	}
	if (listas.descontos) {
		await run('DELETE FROM desc_prod WHERE CLIENTE = :c');
		for (const d of listas.descontos) await run('INSERT INTO desc_prod (CLIENTE, PRODUTO, DESCONTO) VALUES (:c, :p, :d)', { p: d.produto, d: d.desconto });
	}
	if (listas.inscricoes_estaduais) {
		await run("DELETE FROM multiplas_inscricoes WHERE TIPO = 'CLIENTE' AND TIPO_ID = :c");
		for (const x of listas.inscricoes_estaduais) {
			await run("INSERT INTO multiplas_inscricoes (TIPO_ID, INSCRICAO_ESTADUAL, ESTADO, ATIVA, CNPJ, TIPO) VALUES (:c, :i, :uf, :a, :doc, 'CLIENTE')",
				{ i: x.inscricao, uf: x.uf, a: x.ativa, doc: listas.doc || '' });
		}
	} else if (listas.doc) {
		// Documento alterado: as inscrições adicionais acompanham (o desktop consulta pelo CNPJ)
		await run("UPDATE multiplas_inscricoes SET CNPJ = :doc WHERE TIPO = 'CLIENTE' AND TIPO_ID = :c AND CNPJ <> :doc", { doc: listas.doc });
	}
	if (listas.inscricoes_municipais) {
		await run('DELETE FROM inscricoes_cmc WHERE CLIENTE_ID = :c');
		for (const x of listas.inscricoes_municipais) await run('INSERT INTO inscricoes_cmc (CLIENTE_ID, INSCRICAO_CMC, ATIVA) VALUES (:c, :i, :a)', { i: x.inscricao, a: x.ativa });
	}
	if (listas.transacoes) {
		const { empresas, itens } = listas.transacoes;
		if (empresas === null) await run(`DELETE FROM ${PRINCIPAL()}.cliente_transacoes_series WHERE CLIENTE_ID = :c`);
		else if (empresas.length) await run(`DELETE FROM ${PRINCIPAL()}.cliente_transacoes_series WHERE CLIENTE_ID = :c AND FILIAL IN (:empresas)`, { empresas });
		for (const t of itens) {
			await run(`INSERT INTO ${PRINCIPAL()}.cliente_transacoes_series (FILIAL, CLIENTE_ID, TRANSACAO_ID, SERIE_ID) VALUES (:f, :c, :t, :s)`, { f: t.empresa, t: t.transacao, s: t.serie });
		}
	}
}

/** Uma ou mais listas do cliente com os nomes (para o formulário, a comparação e o log). */
async function lerListas(codigo, quais, req) {
	const c = Number(codigo);
	const r = {};
	const tarefas = {
		socios: async () => {
			r.socios = (await consultar(`SELECT TRIM(SOCIO) nome, TRIM(CPF) cpf, DATE_FORMAT(DATA_NASC, '%Y-%m-%d') data_nasc, QUOTA quota
				FROM cli_socios WHERE CLIENTE = :c ORDER BY SEQUENCIA, CODIGO`, { c })).map((s) => ({ ...s, data_nasc: dataTela(s.data_nasc), quota: Number(s.quota) || 0 }));
			const [cli] = await consultar('SELECT TRIM(CONTABIL) contabil, TRIM(CONTABIL_TEL) contabil_tel, RESTRICOES restricoes, NUM_CONSULTA num_consulta FROM cad_clie WHERE CODIGO = :c', { c });
			Object.assign(r, cli ? { contabil: cli.contabil || '', contabil_tel: cli.contabil_tel || '', restricoes: cli.restricoes === 'S' ? 'S' : 'N', num_consulta: Number(cli.num_consulta) || 0 }
				: { contabil: '', contabil_tel: '', restricoes: 'N', num_consulta: 0 });
		},
		avalistas: async () => {
			r.avalistas = await consultar(`SELECT TRIM(NOME) nome, TRIM(SETOR) setor, TRIM(TELEFONE) telefone, TRIM(RAMAL) ramal, TRIM(FAX) fax, TRIM(CELULAR) celular,
				TRIM(EMAIL) email, TRIM(OBSERVACOES) observacoes FROM cli_aval WHERE CLIENTE = :c ORDER BY SEQUENCIA, CODIGO`, { c });
		},
		especialidades: async () => {
			r.especialidades = await consultar(`SELECT ce.ESPECIALIDADE_ID codigo, TRIM(e.DESCRICAO) descricao, TRIM(e.ESPECIFICACAO) especificacao
				FROM cliente_especialidade ce LEFT JOIN especialidades e ON e.ID = ce.ESPECIALIDADE_ID WHERE ce.CLIENTE_ID = :c ORDER BY ce.ID`, { c });
		},
		descontos: async () => {
			r.descontos = (await consultar(`SELECT d.PRODUTO codigo, TRIM(p.DESCRICAO) descricao, d.DESCONTO desconto FROM desc_prod d
				LEFT JOIN cad_prod p ON p.CODIGO = d.PRODUTO WHERE d.CLIENTE = :c ORDER BY p.DESCRICAO, d.PRODUTO`, { c }))
				.map((d) => ({ ...d, produto_id: helper.verificarCodificarPk(d.codigo), desconto: Number(d.desconto) || 0 }));
		},
		inscricoes_estaduais: async () => {
			r.inscricoes_estaduais = await consultar(`SELECT TRIM(INSCRICAO_ESTADUAL) inscricao, ESTADO uf, ATIVA ativa FROM multiplas_inscricoes
				WHERE TIPO = 'CLIENTE' AND TIPO_ID = :c ORDER BY ID`, { c });
		},
		inscricoes_municipais: async () => {
			r.inscricoes_municipais = await consultar('SELECT TRIM(INSCRICAO_CMC) inscricao, ATIVA ativa FROM inscricoes_cmc WHERE CLIENTE_ID = :c ORDER BY ID', { c });
		},
		transacoes: async () => {
			const cond = req ? await filiais.condicao(req, 'cts.FILIAL') : '';
			r.transacoes = await consultar(`SELECT cts.FILIAL empresa, TRIM(e.NOME_REDUZ) empresa_nome, cts.TRANSACAO_ID transacao, TRIM(t.NOME) transacao_nome,
				cts.SERIE_ID serie, TRIM(s.NOME) serie_nome, TRIM(s.SERIE) serie_numero
				FROM ${PRINCIPAL()}.cliente_transacoes_series cts
				LEFT JOIN ${PRINCIPAL()}.empresas e ON e.FILIAL = cts.FILIAL
				LEFT JOIN ${PRINCIPAL()}.transacoes t ON t.FILIAL = cts.FILIAL AND t.CODIGO = cts.TRANSACAO_ID
				LEFT JOIN ${PRINCIPAL()}.series s ON s.CODIGO = cts.SERIE_ID AND s.FILIAL = cts.FILIAL
				WHERE cts.CLIENTE_ID = :c${cond} ORDER BY cts.FILIAL, cts.ID`, { c });
			if (req && cond) {
				const [o] = await consultar(`SELECT COUNT(*) q FROM ${PRINCIPAL()}.cliente_transacoes_series cts WHERE cts.CLIENTE_ID = :c AND NOT (1 = 1${cond})`, { c });
				r.transacoes_outras_empresas = Number(o && o.q) || 0;
			}
		},
	};
	await Promise.all(quais.map((q) => tarefas[q]()));
	return r;
}

const TODAS = ['socios', 'avalistas', 'especialidades', 'descontos', 'inscricoes_estaduais', 'inscricoes_municipais', 'transacoes'];
/** Todas as listas do cliente (req: transações só das empresas liberadas ao usuário). */
const ler = (codigo, req) => lerListas(codigo, TODAS, req);

/** Texto das listas no formato do log (rótulos da tela, valores legíveis). */
function paraLog(l) {
	if (!l) return {};
	const juntar = (itens, fn) => (itens || []).map(fn).join('; ');
	return {
		socios: juntar(l.socios, (s) => [s.nome, s.cpf, s.data_nasc ? `nasc. ${br(s.data_nasc)}` : '', Number(s.quota) ? `${numeroBr(s.quota)}%` : ''].filter(Boolean).join(' · ')),
		contabil: l.contabil || '', contabil_tel: l.contabil_tel || '', restricoes: l.restricoes === 'S' ? 'Sim' : 'Não',
		num_consulta: Number(l.num_consulta) ? String(l.num_consulta) : '',
		avalistas: juntar(l.avalistas, (a) => [a.nome, a.setor, a.telefone || a.celular, a.ramal ? `ramal ${a.ramal}` : '', a.fax ? `fax ${a.fax}` : '', a.email, a.observacoes].filter(Boolean).join(' · ')),
		especialidades: (l.especialidades || []).map((e) => e.descricao || e.codigo).join(', '),
		descontos: juntar(l.descontos, (d) => `${d.codigo} - ${d.descricao || ''}: ${numeroBr(d.desconto)}%`),
		inscricoes_estaduais: juntar(l.inscricoes_estaduais, (x) => `${x.inscricao} (${x.uf})${x.ativa === 'N' ? ' inativa' : ''}`),
		inscricoes_municipais: juntar(l.inscricoes_municipais, (x) => `${x.inscricao}${x.ativa === 'N' ? ' inativa' : ''}`),
		transacoes: juntar(l.transacoes, (t) => `Empresa ${t.empresa}: ${t.transacao} - ${t.transacao_nome || ''} / série ${t.serie_nome || t.serie}`),
	};
}

// Saem junto com o cliente (vínculos do próprio cadastro). desc_prod não: continua contando como uso (USOS em cliente.js)
const EXCLUIR = () => [
	'DELETE FROM cli_socios WHERE CLIENTE IN (:codigos)',
	'DELETE FROM cli_aval WHERE CLIENTE IN (:codigos)',
	'DELETE FROM cliente_especialidade WHERE CLIENTE_ID IN (:codigos)',
	"DELETE FROM multiplas_inscricoes WHERE TIPO = 'CLIENTE' AND TIPO_ID IN (:codigos)",
	'DELETE FROM inscricoes_cmc WHERE CLIENTE_ID IN (:codigos)',
	`DELETE FROM ${PRINCIPAL()}.cliente_transacoes_series WHERE CLIENTE_ID IN (:codigos)`,
];

/** GET /cliente/opcoes_complemento — opções das listas: especialidades, empresas liberadas e transações ativas com as séries. */
async function opcoes(req, res) {
	try {
		const cond = await filiais.condicao(req, 'e.FILIAL');
		const [especialidades, empresas] = await Promise.all([
			consultar("SELECT ID codigo, TRIM(DESCRICAO) descricao, TRIM(ESPECIFICACAO) especificacao FROM especialidades WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO"),
			consultar(`SELECT e.FILIAL codigo, TRIM(e.NOME_REDUZ) nome FROM ${PRINCIPAL()}.empresas e WHERE e.SITUACAO = 'A'${cond} ORDER BY e.FILIAL`),
		]);
		const ids = empresas.map((e) => Number(e.codigo));
		const transacoes = ids.length ? await consultar(`SELECT FILIAL empresa, CODIGO codigo, TRIM(NOME) nome, SERIE1 s1, SERIE2 s2, SERIE3 s3, SERIE4 s4, SERIE5 s5
			FROM ${PRINCIPAL()}.transacoes WHERE FILIAL IN (:ids) AND ATIVA <> 'N' ORDER BY NOME`, { ids }) : [];
		const series = ids.length ? await consultar(`SELECT FILIAL empresa, CODIGO codigo, TRIM(NOME) nome, TRIM(SERIE) serie FROM ${PRINCIPAL()}.series WHERE FILIAL IN (:ids)`, { ids }) : [];
		res.json({
			especialidades,
			empresas,
			transacoes: transacoes.map((t) => ({
				empresa: t.empresa, codigo: t.codigo, nome: t.nome,
				series: [t.s1, t.s2, t.s3, t.s4, t.s5].map(Number).filter(Boolean)
					.map((s) => series.find((x) => Number(x.codigo) === s && Number(x.empresa) === Number(t.empresa))).filter(Boolean)
					.map((s) => ({ codigo: s.codigo, nome: s.nome, serie: s.serie })),
			})).filter((t) => t.series.length),
		});
	} catch (erro) {
		console.error('Opções das listas do cliente:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções das listas do cliente.' });
	}
}

module.exports = { ROTULOS, PERMISSOES, validar, permissoesNecessarias, gravar, ler, lerListas, paraLog, EXCLUIR, opcoes };
