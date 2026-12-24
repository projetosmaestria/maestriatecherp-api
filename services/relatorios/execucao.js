const mysql = require('mysql2/promise');
const bancoEmpresa = require('../../utils/banco_empresa');
const { servidorDaEmpresa } = require('../geral/empresa_cnpj');
const { ErroRelatorio } = require('./definicao');

/*
 * Execução protegida das consultas do gerador de relatórios. O MySQL 5.6 não limita o tempo de uma consulta, então:
 *   - cada relatório usa uma conexão própria, fora do pool das telas, no máximo VAGAS por empresa ao mesmo tempo;
 *   - a transação é só de leitura: nada é gravado, e linhas e totais enxergam os mesmos dados;
 *   - passado o LIMITE_MS do relatório inteiro, ou se o usuário fechar a tela, a consulta é cancelada com KILL QUERY;
 *   - um relatório por vez para cada usuário; a prévia nova cancela a anterior dele.
 * As vagas são contadas por processo da API.
 */

const VAGAS = 2;
const LIMITE_MS = Number(process.env.RELATORIO_LIMITE_MS) || 60000;
const ESPERA_MS = 10000;

const MOTIVOS = {
	tempo: () => new ErroRelatorio('O relatório passou do tempo limite e foi cancelado. Reduza o período ou use mais filtros.', 503),
	substituido: () => new ErroRelatorio('Consulta substituída por uma mais nova.', 409),
	fechado: () => new ErroRelatorio('Consulta cancelada.', 409),
};

const porEmpresa = bancoEmpresa.porEmpresa(() => ({ emUso: 0, fila: [], usuarios: new Map() }));

function ocupar(vagas) {
	if (vagas.emUso < VAGAS) { vagas.emUso++; return Promise.resolve(); }
	return new Promise((ok, falha) => {
		const pedido = { ok };
		pedido.relogio = setTimeout(() => {
			vagas.fila.splice(vagas.fila.indexOf(pedido), 1);
			falha(new ErroRelatorio('Há outros relatórios sendo gerados agora. Tente de novo em alguns instantes.', 429));
		}, ESPERA_MS);
		vagas.fila.push(pedido);
	});
}

function liberar(vagas) {
	const proximo = vagas.fila.shift();
	if (proximo) { clearTimeout(proximo.relogio); proximo.ok(); } else vagas.emUso--;
}

const opcoesConexao = () => {
	const servidor = servidorDaEmpresa(bancoEmpresa.atual());
	return { host: servidor.host, port: Number(servidor.port), user: servidor.user, password: servidor.password, database: `${bancoEmpresa.prefixo()}_principal`, dateStrings: true, connectTimeout: 15000 };
};

/**
 * Roda `trabalho(consultar)` com as proteções. `previa` = pode ser substituída por outra prévia do mesmo usuário.
 * `aoFechar(cancelar)` liga o cancelamento ao fim da conexão do navegador.
 */
async function executar(usuario, trabalho, { previa = false, limiteMs = LIMITE_MS, aoFechar = () => {} } = {}) {
	const vagas = porEmpresa();
	const anterior = vagas.usuarios.get(usuario);
	if (anterior) {
		if (!anterior.previa) throw new ErroRelatorio('Você já tem um relatório sendo gerado. Espere ele terminar.', 429);
		if (!previa) throw new ErroRelatorio('A prévia do relatório ainda está sendo gerada. Tente de novo em alguns instantes.', 429);
		anterior.cancelar('substituido');
	}
	const estado = { previa, motivo: null, conexao: null };
	const opcoes = opcoesConexao();
	estado.cancelar = (motivo) => {
		if (estado.motivo) return;
		estado.motivo = motivo;
		const id = estado.conexao && estado.conexao.threadId;
		if (!id) return;
		mysql.createConnection(opcoes)
			.then((c) => c.query(`KILL QUERY ${Number(id)}`).finally(() => c.end()))
			.catch((e) => { console.error('[Relatórios] Falha ao cancelar a consulta:', e.message); if (estado.conexao) estado.conexao.destroy(); });
	};
	vagas.usuarios.set(usuario, estado);
	aoFechar(() => estado.cancelar('fechado'));

	let ocupou = false;
	let relogio = null;
	try {
		await ocupar(vagas);
		ocupou = true;
		if (estado.motivo) throw MOTIVOS[estado.motivo]();
		relogio = setTimeout(() => estado.cancelar('tempo'), limiteMs);
		estado.conexao = await mysql.createConnection(opcoes);
		const consultar = async (sql) => {
			if (estado.motivo) throw MOTIVOS[estado.motivo]();
			const [linhas] = await estado.conexao.query(sql);
			if (estado.motivo) throw MOTIVOS[estado.motivo]();
			return linhas;
		};
		await consultar("SET SESSION time_zone = '-03:00'");
		await consultar('START TRANSACTION READ ONLY');
		return await trabalho(consultar);
	} catch (erro) {
		if (estado.motivo) throw MOTIVOS[estado.motivo]();
		throw erro;
	} finally {
		clearTimeout(relogio);
		if (vagas.usuarios.get(usuario) === estado) vagas.usuarios.delete(usuario);
		if (estado.conexao) { const c = estado.conexao; estado.conexao = null; c.destroy(); }
		if (ocupou) liberar(vagas);
	}
}

module.exports = { executar, VAGAS, LIMITE_MS };
