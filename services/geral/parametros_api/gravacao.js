const b = require('./banco');
const c = require('./catalogo');
const regras = require('./regras');
const consulta = require('./consulta');
const integracao = require('../token_integracao');
const segredo = require('./segredo');
const demander = require('./demander');
const rotas = require('../../../utils/token_api_rotas');

/*
 * Gravações dos Parâmetros da API, numa transação só. Antes de gravar confere o token (formato e repetição), o usuário
 * de integração e a empresa da Demander. As colunas e listas que só a API do desktop usava (fila, situações,
 * faturamento de pedido de compra, liberações) não são alteradas aqui: valem as do SAX desktop.
 *
 * Erros: ErroParametroApi(status, mensagem, { erros }) — 404 não encontrado, 409 conflito (token repetido, parâmetro
 * 1), 422 dados da tela.
 */

class ErroParametroApi extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const recusar = (status, mensagem, erros) => { throw new ErroParametroApi(status, mensagem, erros && erros.length ? { erros } : undefined); };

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
 * token nem senha em claro. req: quem grava (a empresa da Demander precisa estar entre as que ele vê).
 */
async function salvar(id, pedido, req = null) {
	const novo = !id;
	const cifrado = novo && await segredo.disponivel();
	const resultado = await b.emTransacao(async (t) => {
		const atual = novo ? null : await consulta.ler(id, { t, travar: true });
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
			if (dados.empresa_demander && !(await demander.empresasAtivas(req)).some((e) => e.codigo === dados.empresa_demander)) {
				problemas.push(`Empresa dos pedidos da Demander: a empresa ${dados.empresa_demander} não tem a integração Demander ativa ou não está liberada para você.`);
			}
		}
		if (problemas.length) recusar(422, problemas.length === 1 ? problemas[0] : 'Corrija os dados do parâmetro.', problemas);

		const colunas = regras.paraColunas(dados);
		if (novo) Object.assign(colunas, c.PADROES_DESKTOP, { TIPO: dados.tipo, ...colunasDoToken(tokenNovo, dados.tipo, cifrado) });
		const nomes = Object.keys(colunas);
		let codigo = id;
		if (novo) {
			codigo = await b.inserir(`INSERT INTO ${b.PRI()}.parametro_api_sax (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`, colunas, t);
		} else {
			await b.executar(`UPDATE ${b.PRI()}.parametro_api_sax SET ${nomes.map((n) => `${n} = :${n}`).join(', ')} WHERE ID = :ID_ATUAL`, { ...colunas, ID_ATUAL: id }, t);
		}
		if (dados.empresa_demander !== undefined) await demander.gravarEmpresa(codigo, dados.empresa_demander, t);

		// O que não veio no pedido ficou como estava
		const depois = { ...dados, usuario: dados.usuario === undefined ? (atual || {}).usuario : dados.usuario, empresas: (atual || {}).empresas };
		if (dados.empresa_demander !== undefined) depois.empresas = dados.empresa_demander ? [dados.empresa_demander] : null;

		return {
			id: codigo, novo,
			// Token de integração novo: vai nesta resposta; depois, só por lerToken (quando ver_depois)
			token: novo && dados.tipo === 'INTEGRACAO' ? tokenNovo : undefined,
			ver_depois: !!colunas.TOKEN_CIFRADO,
			antes: regras.resumo(atual), depois: regras.resumo(depois),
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
		if (id === 1) recusar(409, 'O parâmetro 1 é o do MaestriaTech e do aplicativo: ele continua como token de aplicação.');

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

/** Exclui o parâmetro e todas as listas filhas (o desktop deixava as filhas órfãs). O 1 (SAX Web e aplicativo) não sai. */
async function excluir(id) {
	return b.emTransacao(async (t) => {
		const atual = await consulta.ler(id, { t, travar: true });
		if (!atual) recusar(404, `Parâmetro da API ${id} não encontrado.`);
		if (id === 1) recusar(409, 'O parâmetro 1 é o usado pelo MaestriaTech e pelo aplicativo e não pode ser excluído. Para bloquear o acesso, desmarque Ativo.');
		// Só as tabelas filhas que existem nesta base (centro de custo e setor antigos não existem em todas)
		const existentes = new Set((await b.consultar(`SELECT TABLE_NAME AS nome FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN (:tabelas)`,
			{ banco: b.PRI(), tabelas: c.TABELAS_FILHAS }, t)).map((x) => x.nome));
		for (const tabela of c.TABELAS_FILHAS.filter((x) => existentes.has(x))) await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE PARAMETRO_API_SAX_ID = :id`, { id }, t);
		await b.executar(`DELETE FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id`, { id }, t);
		return { id, antes: regras.resumo(atual), logs: [['3', regras.textoLog(id, atual.descricao)]] };
	}).then((r) => { integracao.limparCache(); return r; });
}

module.exports = { salvar, excluir, gerarNovoToken, lerToken, converter, novoColaborador, ErroParametroApi };
