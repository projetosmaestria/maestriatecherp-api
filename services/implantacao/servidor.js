const { spawn } = require('child_process');
const mysql = require('mysql2/promise');

/*
 * Servidores de banco da implantação.
 *
 * - Destino: o IP que o portal informa. Com DB_LOCAL_HOST (desenvolvimento e teste) vale ele no lugar do IP, como no
 *   resto da API (services/geral/empresa_cnpj.js), então nenhum teste manda credencial para fora. Com
 *   IMPLANTACAO_SERVIDORES (IPs separados por vírgula) só esses IPs são aceitos: recomendado em produção, porque a
 *   API envia DB_USER/DB_PASSWORD para o IP informado.
 * - Origem: onde está a base modelo (MODELO_PREFIXO, padrão "modelo"), em MODELO_HOST ou no servidor padrão da API
 *   (DB_LOCAL_HOST, senão DB_HOST). Pode ser outro servidor que o do destino: a cópia é por mysqldump | mysql.
 * - Usuário, senha e porta são os de sempre (DB_USER, DB_PASSWORD, DB_PORT), os mesmos de todos os servidores.
 */

class ErroImplantacao extends Error {
	constructor(mensagem, status = 500) {
		super(mensagem);
		this.status = status;
	}
}

const BANCOS = ['publico', 'principal', 'financeiro', 'producao', 'xlog', 'pedagogico', 'sped_efd'];

function credenciais() {
	if (!process.env.DB_USER || !process.env.DB_PASSWORD) {
		throw new ErroImplantacao('A conexão com o banco não está configurada nesta API (DB_USER/DB_PASSWORD).', 503);
	}
	return { port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER, password: process.env.DB_PASSWORD };
}

function ipsPermitidos() {
	return String(process.env.IMPLANTACAO_SERVIDORES || '').split(',').map((i) => i.trim()).filter(Boolean);
}

/** Servidor onde os bancos do cliente serão criados. */
function servidorDestino(ip) {
	if (process.env.DB_LOCAL_HOST) return { ...credenciais(), host: process.env.DB_LOCAL_HOST };
	const permitidos = ipsPermitidos();
	if (permitidos.length && !permitidos.includes(ip)) {
		throw new ErroImplantacao(`O servidor ${ip} não está liberado para implantação (IMPLANTACAO_SERVIDORES).`, 403);
	}
	return { ...credenciais(), host: ip };
}

/** Servidor da base modelo. */
function servidorOrigem() {
	const host = process.env.MODELO_HOST || process.env.DB_LOCAL_HOST || process.env.DB_HOST;
	if (!host) throw new ErroImplantacao('O servidor da base modelo não está configurado nesta API (MODELO_HOST, DB_LOCAL_HOST ou DB_HOST).', 503);
	return { ...credenciais(), host };
}

const prefixoModelo = () => {
	const prefixo = process.env.MODELO_PREFIXO || 'modelo';
	if (!/^[A-Za-z0-9_]{1,40}$/.test(prefixo)) throw new ErroImplantacao('MODELO_PREFIXO inválido.', 503);
	return prefixo;
};

/** Conexão mysql2 com o servidor (sem banco escolhido); quem chama fecha. */
async function conectar(servidor, extras = {}) {
	try {
		return await mysql.createConnection({ ...servidor, connectTimeout: 15000, multipleStatements: false, charset: 'UTF8_GENERAL_CI', ...extras });
	} catch (erro) {
		throw new ErroImplantacao(`Não foi possível conectar no servidor de banco ${servidor.host}: ${erro.message}`, 502);
	}
}

/** Roda `<caminho> --version`: resolve se o programa existe. */
function existe(caminho) {
	return new Promise((ok) => {
		let filho;
		try {
			filho = spawn(caminho, ['--version'], { windowsHide: true });
		} catch (e) {
			ok(false);
			return;
		}
		filho.on('error', () => ok(false));
		filho.on('close', (codigo) => ok(codigo === 0));
		filho.stdout.resume();
		filho.stderr.resume();
	});
}

let programas = null;
/** mysqldump e mysql: MYSQLDUMP_CAMINHO / MYSQL_CAMINHO ou os do PATH. */
async function localizarProgramas() {
	if (!programas) {
		const dump = process.env.MYSQLDUMP_CAMINHO || 'mysqldump';
		const cliente = process.env.MYSQL_CAMINHO || 'mysql';
		if (!(await existe(dump)) || !(await existe(cliente))) {
			throw new ErroImplantacao('O mysqldump e o mysql (cliente do MySQL) precisam estar instalados no servidor da API, no PATH ou em MYSQLDUMP_CAMINHO e MYSQL_CAMINHO.', 503);
		}
		programas = { dump, cliente };
	}
	return programas;
}

/**
 * Confere o servidor de destino antes de criar qualquer coisa: conecta, vê se algum banco do prefixo já existe (409) e
 * se o usuário pode criar bancos. Devolve a versão do MySQL.
 */
async function conferirDestino(servidor, prefixo) {
	const conexao = await conectar(servidor);
	try {
		const [bancos] = await conexao.query('SHOW DATABASES');
		const nomes = new Set(bancos.map((b) => String(Object.values(b)[0]).toLowerCase()));
		const existentes = BANCOS.filter((b) => nomes.has(`${prefixo}_${b}`.toLowerCase()));
		if (existentes.length || nomes.has(prefixo.toLowerCase())) {
			throw new ErroImplantacao(`Já existem bancos com o prefixo ${prefixo} neste servidor (${existentes.map((b) => `${prefixo}_${b}`).join(', ') || prefixo}). Nada foi alterado.`, 409);
		}
		const [concessoes] = await conexao.query('SHOW GRANTS');
		const texto = concessoes.map((c) => String(Object.values(c)[0])).join('\n');
		const podeCriar = /GRANT ALL PRIVILEGES ON \*\.\*/i.test(texto) || /GRANT [^\n]*CREATE[^\n]* ON \*\.\*/i.test(texto)
			|| texto.toLowerCase().includes(`on \`${prefixo.toLowerCase().replace(/_/g, '\\_')}\\_%\`.*`) || texto.toLowerCase().includes(`on \`${prefixo.toLowerCase()}\\_%\`.*`);
		if (!podeCriar) {
			throw new ErroImplantacao(`O usuário do banco não tem permissão para criar os bancos ${prefixo}_* em ${servidor.host}.`, 503);
		}
		const [[versao]] = await conexao.query('SELECT VERSION() AS v');
		return versao.v;
	} finally {
		await conexao.end().catch(() => {});
	}
}

/** Confere que a base modelo existe e está completa (todos os bancos e as versões anotadas). */
async function conferirModelo(servidor, prefixo) {
	const conexao = await conectar(servidor);
	try {
		const [bancos] = await conexao.query('SHOW DATABASES');
		const nomes = new Set(bancos.map((b) => String(Object.values(b)[0]).toLowerCase()));
		const faltam = BANCOS.filter((b) => !nomes.has(`${prefixo}_${b}`.toLowerCase()));
		if (faltam.length) {
			throw new ErroImplantacao(`A base modelo está incompleta em ${servidor.host}: faltam ${faltam.map((b) => `${prefixo}_${b}`).join(', ')}. Sem ela, a implantação usa o pacote em implantacao/modelo/ (gere com node implantacao/exportar_modelo.js).`, 503);
		}
		const [[v]] = await conexao.query(`SELECT COUNT(*) AS n FROM \`${prefixo}_principal\`.versao_script_sax`);
		if (!v.n) throw new ErroImplantacao('A base modelo não tem versões anotadas (principal.versao_script_sax): o "Atualizar banco" reaplicaria tudo.', 503);
		return v.n;
	} finally {
		await conexao.end().catch(() => {});
	}
}

module.exports = { ErroImplantacao, BANCOS, servidorDestino, servidorOrigem, prefixoModelo, conectar, localizarProgramas, conferirDestino, conferirModelo, ipsPermitidos };
