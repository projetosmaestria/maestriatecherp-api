const crypto = require('crypto');
const servidores = require('./servidor');
const validacao = require('./validacao');
const clonar = require('./clonar');
const pacoteModelo = require('./pacote');
const scriptsApi = require('./scripts_api');
const { criarGravador } = require('./seed/gravador');
const comercio = require('./seed/comercio');

const { ErroImplantacao } = servidores;

/*
 * Implantação de um cliente novo (POST /implantacao, chamado pelo portal de chamados): cria os bancos do prefixo a partir da
 * base modelo, copia os catálogos, aplica os scripts_banco/ da API, grava o seed do pacote Comércio e cadastra a empresa e o
 * supervisor. Veja base_inicial_novos_clientes.md.
 *
 * - Roda em segundo plano, uma implantação por vez nesta instância; o andamento fica em memória por 12 horas (situacao(id)).
 * - Nunca apaga banco que já existia: confere antes que nenhum <prefixo>_* existe e, se uma etapa falhar, apaga só os bancos
 *   que esta implantação criou.
 * - A senha do supervisor só passa por aqui para virar hash: não entra no andamento nem em log.
 */

const VALIDADE_MS = 12 * 60 * 60 * 1000;
const ETAPAS = [
	{ chave: 'conferir', nome: 'Conferir o servidor e a base modelo' },
	{ chave: 'bancos', nome: 'Criar os bancos' },
	{ chave: 'estrutura', nome: 'Criar a estrutura (tabelas, views, gatilhos e rotinas)' },
	{ chave: 'catalogos', nome: 'Copiar os catálogos oficiais' },
	{ chave: 'scripts', nome: 'Aplicar os scripts da API' },
	{ chave: 'versoes', nome: 'Aplicar as versões mais novas do cadastro central' },
	{ chave: 'seed', nome: 'Gravar os dados iniciais, a empresa e o supervisor' },
	{ chave: 'conferencia', nome: 'Conferir a base nova' },
];

const tarefas = new Map();
let emAndamento = null;

const agora = () => new Date().toISOString();

function limparVencidas() {
	const limite = Date.now() - VALIDADE_MS;
	for (const [id, t] of tarefas) if (new Date(t.atualizado).getTime() < limite && t !== emAndamento) tarefas.delete(id);
}

function novaTarefa(dados) {
	return {
		id: crypto.randomBytes(12).toString('hex'),
		situacao: 'aguardando',
		prefixo: dados.prefixo,
		cnpj: dados.empresa.cnpj,
		criado: agora(),
		atualizado: agora(),
		atual: '',
		etapas: ETAPAS.map((e) => ({ chave: e.chave, nome: e.nome, situacao: 'aguardando', detalhe: '' })),
		avisos: [],
		resultado: null,
		erro: null,
	};
}

/** Passo 'versoes': aplica as versões do cadastro central que a base ainda não tem (mesma rotina do "Atualizar banco"). */
async function aplicarVersoesCentrais({ servidor, prefixo }) {
	if (!process.env.XKEYHOSTS_DB_PASSWORD) return { situacao: 'ignorado', motivo: 'O cadastro central de versões não está configurado nesta API (XKEYHOSTS_DB_PASSWORD): a base ficou na versão da modelo.' };
	const atualizar = require('../geral/atualizar_banco');
	const scripts = await atualizar.scriptsCentrais();
	const r = await atualizar.atualizarBanco(servidor, prefixo, scripts);
	if (r.situacao === 'erro' || r.situacao === 'sem_historico') throw new ErroImplantacao(`Falha ao aplicar as versões do cadastro central: ${r.erro}`, 500);
	return { situacao: 'ok', versoes: (r.versoes || []).length };
}

/** Confere o que importa da base nova: bancos, versões anotadas, empresa, supervisor, transação e catálogos. */
async function conferirBase({ servidor, prefixo, dados }) {
	const conexao = await servidores.conectar(servidor);
	try {
		const problemas = [];
		const [bancos] = await conexao.query('SELECT table_schema AS s, COUNT(*) AS n FROM information_schema.tables WHERE table_schema LIKE ? GROUP BY table_schema', [`${prefixo.replace(/_/g, '\\_')}\\_%`]);
		const porBanco = Object.fromEntries(bancos.map((b) => [b.s.slice(prefixo.length + 1), b.n]));
		servidores.BANCOS.forEach((b) => { if (!porBanco[b]) problemas.push(`O banco ${prefixo}_${b} está sem tabelas.`); });
		const [[versoes]] = await conexao.query(`SELECT COUNT(*) AS n FROM \`${prefixo}_principal\`.versao_script_sax`);
		if (!versoes.n) problemas.push('Nenhuma versão anotada em versao_script_sax: o "Atualizar banco" ignoraria a base.');
		const [[empresa]] = await conexao.query(`SELECT COUNT(*) AS n FROM \`${prefixo}_principal\`.empresas WHERE FILIAL = 1`);
		if (empresa.n !== 1) problemas.push('A empresa (filial 1) não foi gravada.');
		const [[supervisor]] = await conexao.query(`SELECT COUNT(*) AS n FROM \`${prefixo}_publico\`.cad_vend WHERE SUPERVISOR = 'S' AND ACESSO = 'S' AND ATIVO = 'S'`);
		if (supervisor.n < 1) problemas.push('O supervisor não foi gravado.');
		const [[catalogo]] = await conexao.query(`SELECT COUNT(*) AS n FROM \`${prefixo}_principal\`.permissoes_funcoes`);
		if (!catalogo.n) problemas.push('O catálogo de permissões está vazio.');
		if (problemas.length) throw new ErroImplantacao(`A base nova não passou na conferência: ${problemas.join(' ')}`, 500);
		return { bancos: porBanco, versoes: versoes.n, cnpj: dados.empresa.cnpj };
	} finally {
		await conexao.end().catch(() => {});
	}
}

function marcar(t, chave, situacao, detalhe = '') {
	const etapa = t.etapas.find((e) => e.chave === chave);
	etapa.situacao = situacao;
	if (detalhe) etapa.detalhe = detalhe;
	t.atual = situacao === 'executando' ? etapa.nome : t.atual;
	t.atualizado = agora();
}

/**
 * Confere a matriz da base nova e devolve de onde ela sai: o pacote de arquivos (padrão, serve num MySQL vazio) ou a base
 * modelo viva no servidor (IMPLANTACAO_MODELO=banco, ou quando não há pacote gerado).
 */
async function prepararFonte() {
	const fonte = pacoteModelo.escolherFonte();
	if (fonte.tipo === 'pacote') {
		const { pacote } = fonte;
		return { origem: null, prefixoOrigem: pacote.prefixo, pacote, resumo: `pacote da base modelo de ${String(pacote.geradoEm || '').slice(0, 10)} com ${pacote.versoesAnotadas} versões anotadas` };
	}
	const origem = servidores.servidorOrigem();
	const prefixoOrigem = servidores.prefixoModelo();
	const anotadas = await servidores.conferirModelo(origem, prefixoOrigem);
	return { origem, prefixoOrigem, pacote: null, resumo: `base modelo ${prefixoOrigem} com ${anotadas} versões anotadas` };
}

async function executar(t, dados) {
	const criados = [];
	let destino = null;
	const detalhe = (texto) => { t.atual = texto; t.atualizado = agora(); };
	try {
		t.situacao = 'executando';
		destino = servidores.servidorDestino(dados.ip);

		marcar(t, 'conferir', 'executando');
		const versao = await servidores.conferirDestino(destino, dados.prefixo);
		const { origem, prefixoOrigem: prefixoModelo, pacote, resumo: resumoFonte } = await prepararFonte();
		await servidores.localizarProgramas();
		marcar(t, 'conferir', 'ok', `MySQL ${versao}; ${resumoFonte}.`);

		marcar(t, 'bancos', 'executando');
		await clonar.criarBancos(destino, dados.prefixo, criados);
		marcar(t, 'bancos', 'ok', `${criados.length} bancos.`);

		marcar(t, 'estrutura', 'executando');
		await clonar.clonarEstrutura({ origem, destino, prefixoOrigem: prefixoModelo, prefixoDestino: dados.prefixo, pacote, aoAvancar: detalhe });
		await clonar.conferirResiduos(destino, prefixoModelo, dados.prefixo);
		marcar(t, 'estrutura', 'ok');

		marcar(t, 'catalogos', 'executando');
		const copiadas = await clonar.copiarCatalogos({ origem, destino, prefixoOrigem: prefixoModelo, prefixoDestino: dados.prefixo, pacote, aoAvancar: detalhe });
		marcar(t, 'catalogos', 'ok', `${copiadas.length} tabelas.`);

		marcar(t, 'scripts', 'executando');
		if (process.env.IMPLANTACAO_APLICAR_SCRIPTS !== 'S') {
			// A modelo já recebeu os scripts (implantacao/aplicar_scripts.js modelo): reaplicar em cada base é lento e não muda nada
			marcar(t, 'scripts', 'ignorado', 'Já aplicados na base modelo (IMPLANTACAO_APLICAR_SCRIPTS=S reaplica na base nova).');
		} else {
			const r = await scriptsApi.aplicarScripts({ servidor: destino, prefixo: dados.prefixo, aoAvancar: detalhe });
			if (r.falhas.length) {
				r.falhas.forEach((f) => t.avisos.push(`Script ${f.script}: ${f.erro}`));
				marcar(t, 'scripts', 'aviso', `${r.aplicados} aplicados, ${r.ja_aplicados} já aplicados, ${r.falhas.length} com falha (veja os avisos).`);
			} else {
				marcar(t, 'scripts', 'ok', `${r.aplicados} aplicados, ${r.ja_aplicados} já aplicados.`);
			}
		}

		marcar(t, 'versoes', 'executando');
		const central = await aplicarVersoesCentrais({ servidor: destino, prefixo: dados.prefixo });
		if (central.situacao === 'ignorado') {
			t.avisos.push(central.motivo);
			marcar(t, 'versoes', 'ignorado', central.motivo);
		} else {
			marcar(t, 'versoes', 'ok', `${central.versoes} versões aplicadas.`);
		}

		marcar(t, 'seed', 'executando');
		const g = await criarGravador(destino, dados.prefixo);
		const ctx = {};
		try {
			for (const etapa of comercio.etapas) {
				detalhe(etapa.nome);
				await etapa.executar({ g, dados, ctx });
			}
		} finally {
			await g.fechar();
		}
		marcar(t, 'seed', 'ok');

		marcar(t, 'conferencia', 'executando');
		const resumo = await conferirBase({ servidor: destino, prefixo: dados.prefixo, dados });
		marcar(t, 'conferencia', 'ok');

		t.resultado = {
			prefixo: dados.prefixo,
			servidor: dados.ip,
			bancos: criados,
			empresa: { cnpj: dados.empresa.cnpj, filial: 1 },
			supervisor: { login: (dados.supervisor.apelido || dados.supervisor.email.split('@')[0]).toUpperCase().slice(0, 20), troca_senha_no_primeiro_acesso: true },
			// Token que o portal guarda como token_api da habilitação (a API o confere em parametro_api_sax)
			token_api: ctx.tokenApi,
			versoes_anotadas: resumo.versoes,
		};
		t.situacao = 'concluido';
		t.atual = '';
	} catch (erro) {
		t.situacao = 'erro';
		t.erro = erro.status && erro.status < 500 ? erro.message : (erro.message || 'Falha na implantação.');
		const etapa = t.etapas.find((e) => e.situacao === 'executando');
		if (etapa) { etapa.situacao = 'erro'; etapa.detalhe = t.erro; }
		console.error(`[Implantação] ${dados.prefixo}: ${erro.message}`);
		// Só os bancos que esta implantação criou
		if (destino && criados.length) {
			const apagados = await clonar.apagarCriados(destino, criados).catch(() => []);
			t.avisos.push(`Bancos criados e desfeitos: ${apagados.join(', ') || 'nenhum'}.`);
		}
		t.atual = '';
	} finally {
		t.atualizado = agora();
		emAndamento = null;
	}
}

/**
 * Valida, confere o servidor (409 se o prefixo já existe lá) e inicia em segundo plano.
 * Devolve a tarefa (sem credenciais) para a rota responder 202. 422 com erros de validação; 409 com outra em andamento.
 */
async function iniciar(corpo) {
	limparVencidas();
	const { dados, erros } = validacao.validar(corpo);
	if (erros.length) {
		const e = new ErroImplantacao('Dados inválidos para a implantação.', 422);
		e.erros = erros;
		throw e;
	}
	if (emAndamento) throw new ErroImplantacao(`Já existe uma implantação em andamento (${emAndamento.prefixo}). Aguarde terminar.`, 409);
	// Falha rápida (409/403/503) antes de aceitar: o prefixo já existe, o IP não é liberado, a modelo não existe
	const destino = servidores.servidorDestino(dados.ip);
	await servidores.conferirDestino(destino, dados.prefixo);
	await prepararFonte();
	await servidores.localizarProgramas();

	const t = novaTarefa(dados);
	tarefas.set(t.id, t);
	emAndamento = t;
	// A tarefa roda sem a senha em lugar nenhum além dos dados desta chamada
	setImmediate(() => executar(t, dados));
	return publica(t);
}

/** Versão da tarefa para responder: nunca leva credenciais. */
function publica(t) {
	return {
		id: t.id, situacao: t.situacao, prefixo: t.prefixo, cnpj: t.cnpj, criado: t.criado, atualizado: t.atualizado, atual: t.atual,
		etapas: t.etapas, avisos: t.avisos, resultado: t.resultado, erro: t.erro,
	};
}

function situacao(id) {
	limparVencidas();
	const t = tarefas.get(String(id || ''));
	return t ? publica(t) : null;
}

module.exports = {
	iniciar, situacao, ETAPAS, ErroImplantacao,
	_teste: { limpar: () => { tarefas.clear(); emAndamento = null; }, executar, novaTarefa, aguardar: () => (emAndamento ? new Promise((ok) => { const i = setInterval(() => { if (!emAndamento) { clearInterval(i); ok(); } }, 5); }) : Promise.resolve()) },
};
