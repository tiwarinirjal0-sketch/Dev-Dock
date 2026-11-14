import bcrypt from 'bcrypt';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';


export async function hashPassword(password) {
    return await bcrypt.hash(password, 10);
}

export async function comparePassword(password, hashed) {
    return await bcrypt.compare(password, hashed);
}

export async function searchFile(dir, fileName) {
               const files = readdirSync(dir);

               for (const file of files) {
                  const filePath = path.join(dir, file);

                  const fileCondition = await stat(filePath);

                  if (fileCondition.isDirectory()) {

                        const result = await searchFile(filePath, fileName);

                        if (result) {
                           return result;
                        }

                  } else if (file.endsWith(fileName)) {

                        
                        return filePath;
                  }
               }

               return null;
            }


export function runCommand(command, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args);

        child.stdout.on("data", data => {
            console.log(`[${command}]: ${data}`);
        });

        child.stderr.on("data", data => {
            console.error(`[${command} ERROR]: ${data}`);
        });

        child.on("error", reject);

        child.on("close", code => {
            if (code === 0) {
                console.log(`${command} completed successfully`);
                resolve();
            } else {
                reject(new Error(`${command} exited with code ${code}`));
            }
        });
    });
}





