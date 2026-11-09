const preferencias = require('../../services/geral/preferencias_usuario');

/*
 * Preferências do próprio usuário no SAX Web (menu do usuário > Tamanho das letras).
 *   GET /preferencias_usuario   { tamanho_fonte: { escolhido, padrao, tamanho, percentual }, niveis: [...] }
 *   PUT /preferencias_usuario   { tamanho_fonte: 'pequeno' | 'normal' | 'grande' | 'muito_grande' | null }
 *                               (null = usar o padrão do sistema)
 * Cada usuário grava só as próprias preferências (o usuário vem do token); não há permissão a conferir.
 */

const niveis = () => preferencias.NIVEIS.map((chave) => ({ chave, rotulo: preferencias.TAMANHOS_FONTE[chave], percentual: preferencias.PERCENTUAIS[chave] }));

module.exports.read = async function (req, res) {
	try {
		res.json({ tamanho_fonte: await preferencias.tamanhoFonte(Number(req.userId) || 0), niveis: niveis() });
	} catch (erro) {
		console.error('Erro ao ler as preferências do usuário:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as suas preferências agora.' });
	}
};

module.exports.update = async function (req, res) {
	try {
		const usuario = Number(req.userId) || 0;
		const corpo = req.body || {};
		if (!Object.prototype.hasOwnProperty.call(corpo, 'tamanho_fonte')) {
			return res.status(422).json({ message: 'Informe o tamanho das letras.', erros: ['Informe o tamanho das letras.'] });
		}
		const valor = corpo.tamanho_fonte === null || corpo.tamanho_fonte === '' ? null : String(corpo.tamanho_fonte);
		if (valor !== null && !preferencias.NIVEIS.includes(valor)) {
			return res.status(422).json({ message: 'Tamanho das letras inválido.', erros: ['Tamanho das letras inválido.'] });
		}
		const atuais = await preferencias.lerUsuario(usuario);
		const novas = { ...atuais };
		if (valor === null) delete novas.tamanho_fonte; else novas.tamanho_fonte = valor;
		try {
			await preferencias.gravarUsuario(usuario, novas);
		} catch (erro) {
			// Ex.: login do "Acesso restrito" sem cadastro de usuário nesta base (a tabela exige o usuário em cad_vend)
			if ((erro.original || erro).errno === 1452) {
				return res.status(422).json({ message: 'Este acesso não tem cadastro de usuário nesta empresa, por isso o tamanho das letras não pode ser gravado.', erros: ['Usuário sem cadastro nesta empresa.'] });
			}
			throw erro;
		}
		res.json({ message: 'Tamanho das letras gravado.', tamanho_fonte: await preferencias.tamanhoFonte(usuario) });
	} catch (erro) {
		console.error('Erro ao gravar as preferências do usuário:', erro);
		res.status(500).json({ message: 'Não foi possível gravar as suas preferências agora.' });
	}
};
