const b = require('./banco');
const c = require('./catalogo');
const regras = require('./regras');
const consulta = require('./consulta');
const integracao = require('../token_integracao');
const segredo = require('./segredo');
const rotas = require('../../../utils/token_api_rotas');

/*
 * Gravações dos Parâmetros da API, numa transação só: o registro principal (parametro_api_sax) e as listas filhas,
 * que são apagadas e gravadas de novo, como TParametroAPISAX.Salvar do desktop. Antes de gravar confere o token
 * (formato e repetição), os códigos das listas e as transações/séries/planos/setores do faturamento.
 *
 * Erros: ErroParametroApi(status, mensagem, { erros }) — 404 não encontrado, 409 conflito (token repetido, parâmetro
 * da fila), 422 dados da tela.
 */

class ErroParametroApi extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const recusar = (status, mensagem, erros) => { throw new ErroParametroApi(status, mensagem, erros && erros.length ? { erros } : undefined); };

/** Códigos que não existem nos cadastros, por lista. */
async function conferirListas(listas, t, problemas) {
	for (const [nome, codigos] of Object.entries(listas)) {
		const itens = await consulta.comNomes(nome, codigos, t);
		const faltando = itens.filter((i) => !i.existe).map((i) => i.codigo);
		if (faltando.length) problemas.push(`${c.LISTAS[nome].rotulo}: não encontrado(s) ${faltando.join(', ')}.`);
	}
}

/** Transação, série, plano e setor de cada linha do faturamento (conforme os combos do desktop). */
async function conferirFaturamento(faturamento, t, problemas) {
	const planos = [...new Set(faturamento.flatMap((f) => [f.plano, f.plano_venda]).filter(Boolean))];
	const setores = [...new Set(faturamento.flatMap((f) => [f.setor, f.setor_venda]).filter(Boolean))];
	const [linhasPlano, linhasSetor] = await Promise.all([
		planos.length ? b.consultar(`SELECT CODIGO AS codigo, TIPO AS tipo, ATIVO AS ativo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO IN (:planos)`, { planos }, t) : [],
		setores.length ? b.consultar(`SELECT CODIGO AS codigo FROM ${b.PRI()}.setores WHERE CODIGO IN (:setores)`, { setores }, t) : [],
	]);
	const plano = new Map(linhasPlano.map((p) => [Number(p.codigo), p]));
	const setor = new Set(linhasSetor.map((s) => Number(s.codigo)));
	const empresas = new Set((await consulta.comNomes('empresas', [...new Set(faturamento.map((f) => f.empresa))], t)).filter((e) => e.existe).map((e) => e.codigo));

	for (const [i, f] of faturamento.entries()) {
		const linha = `Faturamento de pedido de compra, linha ${i + 1}`;
		if (!empresas.has(f.empresa)) { problemas.push(`${linha}: empresa ${f.empresa} não encontrada.`); continue; }
		const ops = await consulta.opcoesFaturamento(f.empresa, t);
		const lado = (lista, transacao, serie, rotulo) => {
			const tr = lista.find((x) => x.codigo === transacao);
			if (!tr) problemas.push(`${linha}: a transação de ${rotulo} ${transacao} não é uma transação de ${rotulo} ativa da empresa ${f.empresa}.`);
			else if (!tr.series.some((s) => Number(s.codigo) === serie)) problemas.push(`${linha}: a série ${serie} não pertence à transação de ${rotulo} ${transacao}.`);
		};
		const conferirPlano = (codigo, rotulo) => {
			const p = plano.get(codigo);
			if (!p) problemas.push(`${linha}: plano financeiro de ${rotulo} ${codigo} não encontrado.`);
			else if (p.tipo !== 'O') problemas.push(`${linha}: o plano financeiro de ${rotulo} ${codigo} é totalizador; escolha um operacional.`);
			else if (p.ativo === 'N') problemas.push(`${linha}: o plano financeiro de ${rotulo} ${codigo} está inativo.`);
		};
		lado(ops.compra, f.transacao, f.serie, 'compra');
		conferirPlano(f.plano, 'compra');
		if (!setor.has(f.setor)) problemas.push(`${linha}: setor de compra ${f.setor} não encontrado.`);
		if (f.faturar_venda) {
			lado(ops.venda, f.transacao_venda, f.serie_venda, 'venda');
			conferirPlano(f.plano_venda, 'venda');
			if (!setor.has(f.setor_venda)) problemas.push(`${linha}: setor de venda ${f.setor_venda} não encontrado.`);
		}
	}
}

/** Regrava as listas da fila e o faturamento (as listas de liberação antigas ficam como estão, para a API do desktop). */
async function gravarFilhas(id, dados, t) {
	for (const tabela of [...c.LISTAS_EDITAVEIS.map((l) => c.LISTAS[l].tabela), 'parametro_api_sax_pedido_compra']) {
		await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE PARAMETRO_API_SAX_ID = :id`, { id }, t);
	}
	for (const nome of c.LISTAS_EDITAVEIS) {
		const def = c.LISTAS[nome];
		const codigos = dados.listas[nome];
		if (!codigos.length) continue;
		const valores = codigos.map((_, i) => `(:id, :c${i})`).join(', ');
		await b.executar(`INSERT INTO ${b.PRI()}.${def.tabela} (PARAMETRO_API_SAX_ID, ${def.coluna}) VALUES ${valores}`,
			Object.fromEntries([['id', id], ...codigos.map((cod, i) => [`c${i}`, cod])]), t);
	}
	for (const f of dados.faturamento) {
		await b.executar(`INSERT INTO ${b.PRI()}.parametro_api_sax_pedido_compra (PARAMETRO_API_SAX_ID, EMPRESA_ID, TRANSACAO_ID, SERIE_ID,
			PLANO_FINANCEIRO_ID, SETOR_ID, FATURAR_PEDIDO_VENDA, TRANSACAO_VENDA_ID, SERIE_VENDA_ID, PLANO_FINANCEIRO_VENDA_ID, SETOR_VENDA_ID)
			VALUES (:id, :empresa, :transacao, :serie, :plano, :setor, :faturar, :transacao_venda, :serie_venda, :plano_venda, :setor_venda)`,
		{ id, ...f, faturar: f.faturar_venda ? 'S' : 'N' }, t);
	}
}

/** O colaborador escolhido precisa ser de integração. */
async function conferirColaborador(codigo, t, problemas) {
	if (!codigo) return;
	const [v] = await b.consultar(`SELECT CODIGO, INTEGRACAO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo }, t);
	if (!v) problemas.push(`Usuário de integração ${codigo} não encontrado.`);
	else if (String(v.INTEGRACAO || 'N') !== 'S') problemas.push(`O colaborador ${codigo} não é um usuário de integração. Escolha um da lista ou crie um novo.`);
}

/**
 * Colunas do token novo: aplicação guarda o texto (a API do desktop e o SAX Web o leem); integração guarda o hash e, com
 * a coluna TOKEN_CIFRADO na base (cifrado), o token cifrado para um supervisor poder vê-lo de novo.
 */
function colunasDoToken(token, tipo, cifrado) {
	const integra = tipo === 'INTEGRACAO';
	return {
		TOKEN: integra ? null : token, TOKEN_HASH: integracao.hash(token), TOKEN_PREFIXO: token.slice(0, 8),
		...(cifrado ? { TOKEN_CIFRADO: integra ? segredo.cifrar(token) : null } : {}),
	};
}

/**
 * Inclui (id = 0) ou altera um parâmetro. Devolve { id, novo, antes, depois, logs }; antes/depois são resumos sem
 * token nem senha em claro.
 */
async function salvar(id, pedido) {
	const novo = !id;
	const cifrado = novo && await segredo.disponivel();
	const resultado = await b.emTransacao(async (t) => {
		const atual = novo ? null : await consulta.ler(id, { t, travar: true, nomes: false });
		if (!novo && !atual) recusar(404, `Parâmetro da API ${id} não encontrado.`);

		const { dados, problemas } = regras.normalizar(pedido, { novo, tipoAtual: atual ? atual.tipo : null });
		let tokenNovo = null;
		if (novo) tokenNovo = dados.tipo === 'INTEGRACAO' ? regras.novoToken() : dados.token;
		if (!problemas.length) {
			if (tokenNovo) {
				const [repetido] = await b.consultar(`SELECT ID FROM ${b.PRI()}.parametro_api_sax WHERE TOKEN_HASH = :h OR TOKEN = :token LIMIT 1`, { h: integracao.hash(tokenNovo), token: tokenNovo }, t);
				if (repetido) recusar(409, `Este token já é usado pelo parâmetro ${repetido.ID}. Gere um novo token.`);
			}
			await conferirColaborador(dados.colaborador_id, t, problemas);
			await conferirListas(dados.listas, t, problemas);
			await conferirFaturamento(dados.faturamento, t, problemas);
		}
		if (problemas.length) recusar(422, problemas.length === 1 ? problemas[0] : 'Corrija os dados do parâmetro.', problemas);

		const colunas = regras.paraColunas(dados);
		if (novo) Object.assign(colunas, { TIPO: dados.tipo, ...colunasDoToken(tokenNovo, dados.tipo, cifrado) });
		const nomes = Object.keys(colunas);
		let codigo = id;
		if (novo) {
			codigo = await b.inserir(`INSERT INTO ${b.PRI()}.parametro_api_sax (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`, colunas, t);
		} else {
			await b.executar(`UPDATE ${b.PRI()}.parametro_api_sax SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE ID = :ID_ATUAL`, { ...colunas, ID_ATUAL: id }, t);
		}
		await gravarFilhas(codigo, dados, t);

		return {
			id: codigo, novo,
			// Token de integração novo: vai nesta resposta; depois, só por lerToken (quando ver_depois)
			token: novo && dados.tipo === 'INTEGRACAO' ? tokenNovo : undefined,
			ver_depois: !!colunas.TOKEN_CIFRADO,
			antes: regras.resumo(atual), depois: regras.resumo(dados),
			senha_alterada: dados.senha !== undefined,
			logs: [[novo ? '1' : '2', regras.textoLog(codigo, dados.descricao)]],
		};
	});
	integracao.limparCache();
	return resultado;
}

/**
 * Gera um token novo para o parâmetro. Integração: o anterior continua valendo por 7 dias (prazo de troca) e o
 * novo fica com o hash e cifrado. Aplicação: o texto é trocado na hora (o anterior deixa de valer). ver_depois: dá para
 * um supervisor ver o token de novo.
 */
async function gerarNovoToken(id) {
	const cifrado = await segredo.disponivel();
	const r = await b.emTransacao(async (t) => {
		const [atual] = await b.consultar(`SELECT ID, DESCRICAO, TIPO, TOKEN_HASH FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id FOR UPDATE`, { id }, t);
		if (!atual) recusar(404, `Parâmetro da API ${id} não encontrado.`);
		const token = regras.novoToken();
		const tipo = atual.TIPO || 'APLICACAO';
		const colunas = colunasDoToken(token, tipo, cifrado);
		const anterior = tipo === 'INTEGRACAO' && atual.TOKEN_HASH ? atual.TOKEN_HASH : null;
		await b.executar(`UPDATE ${b.PRI()}.parametro_api_sax SET TOKEN = :TOKEN, TOKEN_HASH = :TOKEN_HASH, TOKEN_PREFIXO = :TOKEN_PREFIXO,${cifrado ? ' TOKEN_CIFRADO = :TOKEN_CIFRADO,' : ''}
			TOKEN_ANTERIOR_HASH = :anterior, TOKEN_ANTERIOR_ATE = IF(:anterior IS NULL, NULL, DATE_ADD(NOW(), INTERVAL ${integracao.DIAS_TOKEN_ANTERIOR} DAY)),
			AVISO_VALIDADE_EM = NULL WHERE ID = :id`, { ...colunas, anterior, id }, t);
		const [depois] = await b.consultar(`SELECT TOKEN_ANTERIOR_ATE FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id`, { id }, t);
		return { id, token, tipo, descricao: atual.DESCRICAO || '', ver_depois: !!(colunas.TOKEN || colunas.TOKEN_CIFRADO), anterior_ate: regras.dataHora(depois.TOKEN_ANTERIOR_ATE) };
	});
	integracao.limparCache();
	return r;
}

/** Token completo: o guardado em texto (aplicação e integração convertida) ou o cifrado (integração). */
async function lerToken(id) {
	const cifrado = await segredo.disponivel();
	const [r] = await b.consultar(`SELECT ID, DESCRICAO, TOKEN, TIPO${cifrado ? ', TOKEN_CIFRADO, TOKEN_HASH' : ''} FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id`, { id });
	if (!r) recusar(404, `Parâmetro da API ${id} não encontrado.`);
	const token = r.TOKEN || segredo.decifrar(r.TOKEN_CIFRADO, r.TOKEN_HASH);
	if (!token) recusar(409, 'Este token não pode ser mostrado de novo: só a assinatura dele ficou guardada. Se ele se perdeu, use "Gerar novo token" e atualize a integração.');
	return { id: r.ID, descricao: r.DESCRICAO || '', token };
}

/** Cria um colaborador de integração: ativo, sem acesso ao sistema (não faz login) e sem permissões. */
async function criarColaborador(nome, t) {
	const n = String(nome || '').trim();
	if (!n) recusar(422, 'Informe o nome do usuário de integração.');
	if (n.length > 50) recusar(422, 'O nome do usuário de integração tem no máximo 50 caracteres.');
	const hoje = new Date().toISOString().slice(0, 10);
	const codigo = await b.inserir(`INSERT INTO ${b.PUB()}.cad_vend (NOME, APELIDO, ATIVO, ACESSO, SUPERVISOR, BLOQUEADO, INTEGRACAO, TIPO, DATA_CADASTRO, OBSERVACOES)
		VALUES (:nome, :apelido, 'S', 'N', 'N', 'N', 'S', 'V', :hoje, :obs)`,
	{ nome: n, apelido: n.slice(0, 20), hoje, obs: 'Usuário de integração da API (Parâmetros > Parâmetros da API). Não faz login no sistema.' }, t);
	return codigo;
}

/**
 * Converte um token de aplicação em token de integração ligado a um colaborador de integração novo (ou a um que já
 * existe). O colaborador novo recebe as permissões equivalentes às colunas recurso×método marcadas no token
 * (utils/token_api_rotas.js) e as filiais da lista de empresas do token (todas, se o token liberava todas) — só as
 * que quem converte também tem (concedidas: lista de códigos que o usuário pode dar; supervisor: todas). O token
 * continua o mesmo e vale direto por 90 dias, para a integração antiga ter tempo de passar à troca por JWT.
 */
async function converter(id, pedido, { podeConceder, filiaisDeQuemConverte, supervisor }) {
	const r = await b.emTransacao(async (t) => {
		const [atual] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id FOR UPDATE`, { id }, t);
		if (!atual) recusar(404, `Parâmetro da API ${id} não encontrado.`);
		if (atual.TIPO === 'INTEGRACAO') recusar(409, 'Este token já é de integração.');
		if (id === 1) recusar(409, 'O parâmetro 1 é o da fila de integração e do MaestriaTech: ele continua como token de aplicação.');

		let colaborador = Number(pedido.colaborador_id) || 0;
		let criado = false;
		const concedidas = [];
		const naoConcedidas = [];
		let filiais = [];
		let virouSupervisor = false;
		if (colaborador) {
			const problemas = [];
			await conferirColaborador(colaborador, t, problemas);
			if (problemas.length) recusar(422, problemas[0]);
		} else {
			colaborador = await criarColaborador(pedido.nome || atual.DESCRICAO || `Integração ${id}`, t);
			criado = true;
			const { codigos, todas } = rotas.codigosDaLinha(atual, c.PREFIXOS, c.METODOS);
			if (todas && supervisor) {
				await b.executar(`UPDATE ${b.PUB()}.cad_vend SET SUPERVISOR = 'S' WHERE CODIGO = :colaborador`, { colaborador }, t);
				virouSupervisor = true;
			} else {
				for (const codigo of codigos) ((await podeConceder(codigo)) ? concedidas : naoConcedidas).push(codigo);
				if (concedidas.length) {
					await b.executar(`INSERT IGNORE INTO ${b.PRI()}.permissoes (VENDEDOR, OPCOES, MODULO_ID)
						SELECT :colaborador, f.ITEM_IDX, i.modulo_id FROM ${b.PRI()}.permissoes_funcoes f
						LEFT JOIN ${b.PRI()}.permissoes_item i ON i.id = f.PERMISSOES_ITEM_ID WHERE f.ITEM_IDX IN (:codigos)`, { colaborador, codigos: concedidas }, t);
				}
			}
			// Filiais: as da lista do token (ou todas) — e, para quem não é supervisor, só as que ele próprio vê
			if (String(atual.PERMITIR_TODAS_EMPRESAS || 'S') === 'N') {
				filiais = (await b.consultar(`SELECT DISTINCT EMPRESA_ID AS f FROM ${b.PRI()}.parametro_api_sax_empresas WHERE PARAMETRO_API_SAX_ID = :id`, { id }, t)).map((x) => Number(x.f));
			} else {
				filiais = (await b.consultar(`SELECT FILIAL AS f FROM ${b.PRI()}.empresas`, {}, t)).map((x) => Number(x.f));
			}
			if (filiaisDeQuemConverte) filiais = filiais.filter((f) => filiaisDeQuemConverte.includes(f));
			if (filiais.length) {
				await b.executar(`INSERT IGNORE INTO ${b.PRI()}.usuario_filial (LIG_ID_USUARIO, LIG_ID_FILIAL) VALUES ${filiais.map((_, i) => `(:colaborador, :f${i})`).join(', ')}`,
					Object.fromEntries([['colaborador', colaborador], ...filiais.map((f, i) => [`f${i}`, f])]), t);
			}
		}
		const direto = new Date(Date.now() + c.LIMITES.dias_direto * 86400000).toISOString().slice(0, 10);
		await b.executar(`UPDATE ${b.PRI()}.parametro_api_sax SET TIPO = 'INTEGRACAO', COLABORADOR_ID = :colaborador,
			ACEITA_TOKEN_DIRETO_ATE = IFNULL(ACEITA_TOKEN_DIRETO_ATE, :direto) WHERE ID = :id`, { colaborador, direto, id }, t);
		return { id, descricao: atual.DESCRICAO || '', colaborador, criado, concedidas, nao_concedidas: naoConcedidas, filiais, supervisor: virouSupervisor, direto_ate: direto };
	});
	integracao.limparCache();
	return r;
}

/** Usuário de integração novo, para um token novo (sem permissões nem filiais: o supervisor as configura). */
async function novoColaborador(nome) {
	return b.emTransacao(async (t) => ({ codigo: await criarColaborador(nome, t) }));
}

/** Exclui o parâmetro e todas as listas filhas (o desktop deixava as filhas órfãs). O da fila (ID 1) não sai. */
async function excluir(id) {
	return b.emTransacao(async (t) => {
		const atual = await consulta.ler(id, { t, travar: true, nomes: false });
		if (!atual) recusar(404, `Parâmetro da API ${id} não encontrado.`);
		if (id === 1) recusar(409, 'O parâmetro 1 é o usado pela fila de integração do MaestriaTech e não pode ser excluído. Para bloquear o acesso, desmarque Ativo.');
		// Só as tabelas filhas que existem nesta base (centro de custo e setor antigos não existem em todas)
		const existentes = new Set((await b.consultar(`SELECT TABLE_NAME AS nome FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN (:tabelas)`,
			{ banco: b.PRI(), tabelas: c.TABELAS_FILHAS }, t)).map((x) => x.nome));
		for (const tabela of c.TABELAS_FILHAS.filter((x) => existentes.has(x))) await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE PARAMETRO_API_SAX_ID = :id`, { id }, t);
		await b.executar(`DELETE FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id`, { id }, t);
		return { id, antes: regras.resumo(atual), logs: [['3', regras.textoLog(id, atual.descricao)]] };
	}).then((r) => { integracao.limparCache(); return r; });
}

module.exports = { salvar, excluir, gerarNovoToken, lerToken, converter, novoColaborador, ErroParametroApi };
